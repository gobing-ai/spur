import { getEnvVars, SPUR_ENV_VARS, type SpurConfig } from '@gobing-ai/spur-config';
import {
    findPrefixCollisions,
    isLocalHost,
    type ProjectEntry,
    resolveProjectPrefix,
} from '@gobing-ai/spur-config/loader';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import {
    authorizeApiRequest,
    isCredentialedOutcome,
    type LocalApiPolicy,
    recordDeprecatedLocalApiAccess,
} from './api-auth';
import {
    handleBoardSessionDelete,
    handleBoardSessionPost,
    isCrossSiteCookieWrite,
    isPublicHttpsRequest,
    readBoardSessionCookie,
    verifyBoardSession,
} from './board-session';
import {
    type CallerPrincipal,
    type CallerScope,
    DELEGATED_CALLER_HEADER,
    DELEGATED_SCOPES_HEADER,
    hasCallerScope,
    narrowToDelegatedScopes,
    resolveCallerToken,
} from './caller-registry';
import { type ExposedSurface, forwardingExposureViolation, isLoopbackBind } from './exposure-guard';
import { allowedHostnames, isAllowedHost, normalizeHostname, rejectHost } from './host-guard';
import {
    extractBearerToken,
    FORWARDING_HEADER_NAMES,
    hasForwardingHeaders,
    hostHeaderHostname,
    isGenuinelyLocalIngress,
    isLoopbackRemoteAddress,
} from './local-ingress';
import { readLocalToken } from './local-token';
import { loopbackFetch } from './loopback-client';
import { authorizeManifestTool, type ManifestEffect, manifestToolDescriptor } from './mcp-manifest-tools';
import { resolveMcpNamespace } from './mcp-namespace';
import { resolveProjectMcpTools, workflowToolDescriptor } from './mcp-workflow-tools';
import { pinnedFetch } from './peer-certificate';
import {
    decodePeerRoute,
    guardEventStream,
    type ImportedProjectRow,
    importedProjectRoutePrefix,
    peerRouteScope,
    readImportedProjection,
    resolveImportedAgainstLocal,
} from './peer-imports';
import { readPeersFile } from './peer-store';
import {
    GATEWAY_FAVICON_SVG,
    type GatewayIndexCollision,
    type GatewayIndexDiagnostic,
    type GatewayIndexMcp,
    type GatewayIndexNamespace,
    type GatewayIndexPeerSummary,
    type GatewayIndexProject,
    type GatewayIndexRouting,
    renderGatewayIndex,
} from './project-gateway-html';
import { isPortLive, normalizeProjectPath } from './project-process';
import { isSessionSignInBlocked, recordSessionSignInFailure, recordSessionSignInSuccess } from './session-rate-limit';

/**
 * The one-port project gateway's request handler (feature K4, ADR-151 §4).
 *
 * Pure: no `Bun.serve`, no registry writes. `apps/server` owns the listener and the CLI composes
 * the deps; every side effect arrives through {@link GatewayDeps}, so the routing contract is
 * testable against real stub upstreams without binding the gateway port.
 */

/** What the gateway needs from the rest of the system. */
export interface GatewayDeps {
    /** Every registry entry — remote entries are filtered out by the handler. */
    listProjects(): Promise<ProjectEntry[]>;
    /** Start or adopt one project's `spur self serve` and resolve its loopback port. */
    ensureUpstream(entry: ProjectEntry): Promise<number>;
    /** Remove a registered project entry from `projects.json`. */
    removeProject?: (path: string, host?: string) => Promise<boolean>;
    /**
     * Stop one project's serve, ownership-verified (K47 R13). Omitted means the lifecycle stop and
     * restart endpoints answer 501, exactly like an absent `removeProject`.
     */
    stopProject?: (entry: ProjectEntry) => Promise<{ stopped: boolean; reason?: string }>;
    /** Test seam; defaults to the global `fetch`. */
    fetchUpstream?: typeof fetch;
    /** The gateway's own fixed port, echoed by `/api/health`. */
    port: number;
    /** Public-origin edge policy (host guard + CSRF). Omitted means loopback-only trust. */
    edge?: GatewayEdgeOptions;
    /** Structured event sink (the CLI composes a JSONL log); omission disables event logging. */
    onEvent?: (event: GatewayEvent) => void;
    /**
     * One MCP call that failed before its resolved project could record it. The project's own ledger
     * is the only place its Board looks, so the CLI composes a best-effort writer here.
     */
    onMcpCallFailed?: (failure: GatewayMcpCallFailure) => void;
    /**
     * Gateway-hosted MCP handler for the root `/mcp` route (task 1382). Injected by `apps/server` so
     * this layer stays transport-free; omitted means `/mcp` is a 404, never a proxy attempt. The
     * registry is built here (it needs `ensureUpstream`'s de-duplication) and handed in (task 1383).
     */
    mcp?: (req: Request, registry: McpGatewayRegistry) => Promise<Response>;
    mcpAuth?: { envName: string; tokenPresent: boolean };
    /** The five `sp_*` built-in descriptors, supplied by `apps/server` (task 1383 R1). */
    builtinTools?: () => McpGatewayTool[];
    /** Project bearer token for upstream calls; the gateway env holds one shared value (closed Q&A). */
    projectMcpToken?: () => string | undefined;
    /** MCP namespace inherited by project servers the gateway starts. */
    projectMcpNamespace?: string;
    /** Read workflow layer configuration without starting the project. */
    loadProjectConfig?: (root: string) => Promise<SpurConfig | null>;
    /** The MCP protocol version header the project adapter requires (task 1383 R3). */
    mcpProtocolVersion?: string;
    /** G93 1705: the gateway listener's bind host, for local ingress classification. */
    bindHost?: string;
    /** G93 1705: the socket peer address lookup the Bun adapter supplies. */
    remoteAddress?: (req: Request) => string | undefined;
    /** G93 1705: environment for auth tokens, caller registry and local token resolution. */
    env?: Record<string, string | undefined>;
    /** G93 1705: NAME of the unified operator token variable (`server.auth.tokenEnv`). */
    tokenEnv?: string | null;
    /** G93 1705: `server.auth.localApi` policy for uncredentialed local API calls (default `require`). */
    localApi?: LocalApiPolicy;
    /** Public hostname where the trusted loopback proxy authenticates all Board requests. */
    boardAuthHost?: string;
    /** G93 1707: gateway-owned machine pairing routes (`/api/peers`, `/api/peers/invite`). */
    peers?: (req: Request) => Promise<Response>;
    /** G93 1709: pinned-fetch seam for peer project proxying and inventory refresh. */
    pinnedFetchImpl?: typeof fetch;
}

/** The subset of an MCP tool descriptor the gateway aggregates (task 1383 R1). */
export interface McpGatewayTool {
    name: string;
    description?: string;
    /** Passed through opaquely, like the server's `McpToolDescriptor.inputSchema`. */
    inputSchema?: unknown;
}

/** One local project's routing facts, recomputed per request — the gateway keeps no cache. */
export interface GatewayMcpRoute {
    entry: ProjectEntry;
    prefix: string;
    namespace: string | null;
    tools: Array<{
        name: string;
        description?: string;
        inputSchema?: unknown;
        /** B94 1716 R1: internal origin/effect metadata; stripped from the public descriptor. */
        origin: 'workflow' | 'manifest';
        effect?: ManifestEffect;
        annotations?: unknown;
    }>;
}

/**
 * The request facts the server adapter parsed for one call (1446 R3), structurally the transport's
 * `McpRequestMeta` — `packages/app` owns no `apps/server` import.
 */
export interface GatewayMcpRequestMeta {
    /** Delivering hop; the gateway only ever forwards its own `gateway` and the actor. */
    via: 'direct' | 'gateway' | 'stdio';
    /** Already-sanitized `X-Spur-Actor`, or `null`. Re-checked before it becomes a header. */
    actor: string | null;
    /** 1656 R2: the verified principal (never from a request header). */
    principal?: {
        callerId: string;
        /** B94 1716: verified scopes consumed by the shared manifest policy. */
        scopes?: readonly string[];
        legacyOperator?: boolean;
        anonymous?: boolean;
        /** G93 1704: canonical project identities this caller is limited to, when present. */
        projects?: readonly string[];
    } | null;
    /** 1656 R2: the caller's own Authorization header, forwarded for upstream revalidation. */
    authorization?: string | null;
}

/**
 * The gateway's own MCP registry (task 1383). Structurally the server's `McpHandlerRegistry`, plus
 * the route table `tools/call` needs; declared here so `packages/app` owns no server import.
 */
export interface McpGatewayRegistry {
    listTools(meta?: GatewayMcpRequestMeta): Promise<McpGatewayTool[]>;
    callTool(name: string, args: Record<string, unknown>, meta?: GatewayMcpRequestMeta): Promise<unknown>;
    listResources(): Promise<unknown[]>;
    readResource(uri: string): Promise<unknown>;
    namespace(): string | null;
    discoverExtras(): Promise<{ projects: unknown[]; diagnostics: unknown[] }>;
}

/** What {@link GatewayDeps.onMcpCallFailed} receives; argument values never travel, only their names. */
export interface GatewayMcpCallFailure {
    entry: ProjectEntry;
    tool: string;
    argKeys: string[];
    /** The same stable code `mcp.call.failed` carries. */
    reason: string;
    message: string;
    durationMs: number;
    /** Shape-checked `X-Spur-Actor`, or `null`. */
    actor: string | null;
}

/** Structured gateway event kinds (feature K42, task 1384 R1; `upstream.warm`: task 1615). */
export type GatewayEventKind =
    | 'upstream.ensure'
    | 'upstream.warm'
    | 'upstream.restart'
    | 'proxy.unreachable'
    | 'route.collision'
    | 'guard.host'
    | 'guard.csrf'
    | 'guard.exposure'
    | 'guard.deprecated'
    | 'mcp.call.failed'
    | 'mcp.request.rejected'
    | 'mcp.bridge.failed';

/**
 * One gateway occurrence handed to `GatewayDeps.onEvent`.
 *
 * Never carries request headers, query strings or bodies (task 1384 R3): request data is limited
 * to the URL pathname. Extra fields beyond the named ones are reserved for future kinds.
 */
export interface GatewayEvent {
    ts: string;
    kind: GatewayEventKind;
    name?: string;
    prefix?: string;
    path?: string;
    reason?: string;
    outcome?: 'ok' | 'failed';
    ms?: number;
    status?: number;
    dialed?: string[];
    names?: string[];
}

/** Public-origin policy the gateway enforces before any upstream contact. */
export interface GatewayEdgeOptions {
    /** The name the gateway binds — accepted besides `localhost` and IP literals. */
    bindHost: string;
    /** Tunnel hostnames the operator configured (`server.gateway.allowedHosts`). */
    allowedHosts: readonly string[];
}

/** Hop-by-hop headers never forwarded in either direction (RFC 7230 §6.1). */
const HOP_BY_HOP = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
]);

/** Response headers the gateway must drop: Bun's fetch already decoded a compressed body. */
const DECODED = ['content-encoding', 'content-length'];

/** Test seam for {@link isGatewayAnswering}: the CLI's gateway URL column must not depend on a live port. */
let gatewayProbeOverride: ((port: number) => Promise<boolean>) | undefined;

/** Replace the gateway probe in tests (pass `undefined` to restore the real HTTP probe). */
export function setGatewayProbeForTests(probe: ((port: number) => Promise<boolean>) | undefined): void {
    gatewayProbeOverride = probe;
}

/**
 * Answer true when a project gateway serves `GET /api/health` on `port`.
 *
 * Probes `localhost`, not `127.0.0.1`: the gateway binds `server.host` (default `localhost`), which
 * Bun resolves to `::1` on macOS — an IPv4-only probe then reports a healthy gateway as down.
 * Used by `spur projects list` (URL column) and `spur mcp --gateway` (launch refusal). Bounded at
 * 2 s: a closed port is refused immediately, so the bound only matters for a live gateway whose
 * answer a loaded host delayed — a 200 ms bound refused one that had just served a request. It
 * never starts a gateway, and any failure (refused, timeout, non-2xx, not a gateway) reads `false`.
 */
/** Outcome of probing `http://localhost:<port>/api/health` for a Spur gateway. */
export type GatewayHealthProbe =
    | { kind: 'gateway'; status: number; body: Record<string, unknown> }
    | { kind: 'foreign'; status: number }
    | { kind: 'free'; error: unknown };

/** Minimal fetch signature accepted by gateway probe helpers (no Bun-specific extensions). */
export type GatewayFetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Single canonical loopback probe for a Spur gateway listener. Distinguishes our own
 * `gateway: true` JSON health response from any other HTTP listener (including non-JSON
 * 200 responses, which must read `'foreign'`, never `'free'`) and unreachable ports.
 */
export async function probeGatewayHealth(
    port: number,
    options: {
        timeoutMs?: number;
        fetchImpl?: GatewayFetchFn;
        redirect?: RequestInit['redirect'];
        env?: Record<string, string | undefined>;
    } = {},
): Promise<GatewayHealthProbe> {
    const fetchImpl = loopbackFetch((options.fetchImpl ?? fetch) as typeof fetch, {
        ...(options.env !== undefined ? { env: options.env } : {}),
    });
    let res: Response;
    try {
        res = await fetchImpl(`http://localhost:${port}/api/health`, {
            ...(options.redirect !== undefined ? { redirect: options.redirect } : {}),
            signal: AbortSignal.timeout(options.timeoutMs ?? 2000),
        });
    } catch (error) {
        return { kind: 'free', error };
    }
    if (!res.ok) return { kind: 'foreign', status: res.status };
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (body !== null && typeof body === 'object' && !Array.isArray(body) && body.gateway === true) {
        return { kind: 'gateway', status: res.status, body };
    }
    return { kind: 'foreign', status: res.status };
}

/** Return true iff a live Spur gateway responds with `gateway: true` on `port`. */
export async function isGatewayAnswering(port: number, fetchImpl: GatewayFetchFn = fetch): Promise<boolean> {
    if (gatewayProbeOverride !== undefined) return gatewayProbeOverride(port);
    const probe = await probeGatewayHealth(port, { timeoutMs: 2000, fetchImpl });
    return probe.kind === 'gateway';
}

/**
 * Classify a gateway port: `gateway` (our own `gateway: true` health answer), `foreign` (something
 * else answers) or `free` (nothing reachable).
 *
 * Probes `localhost` for the same reason {@link isGatewayAnswering} does — the gateway binds
 * `server.host`, not `127.0.0.1`.
 */
export async function probeGatewayPort(
    port: number,
    fetchImpl: GatewayFetchFn = fetch,
): Promise<'gateway' | 'foreign' | 'free'> {
    const probe = await probeGatewayHealth(port, { timeoutMs: 200, fetchImpl });
    return probe.kind;
}

/** Where a spawned serve writes its own log — named in the 502 so the operator knows where to look. */
export const GATEWAY_START_LOG = '.spur/run/serve-spawn.log';

/**
 * Startup auto-warm fan-out bound (task 1615): every warm may spawn a project serve, so a registry
 * of N scheduled projects never starts N processes at the same instant.
 */
const WARM_CONCURRENCY = 4;

/** Form/text content types a browser can send cross-site without a CORS preflight. */
const SIMPLE_FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

/** Origin-bearing methods that reach a mutation; everything else is safe by definition. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Public-origin guard: host allowlist (421), then same-origin CSRF (403) for non-safe methods.
 *
 * The browser talks to the tunnel origin while the upstream only ever sees loopback, so both checks
 * happen here — no project serve is modified and no forwarded header is trusted. Returns `null` when
 * the request may proceed. `/<prefix>/a2a/*` and `/<prefix>/mcp/*` are exempt: those routes are
 * bearer-authenticated, which a cross-site simple request cannot produce.
 */
export function gatewayGuard(req: Request, options: GatewayEdgeOptions): Response | null {
    const allowed = allowedHostnames(
        options.bindHost,
        options.allowedHosts.map((host) => (/^https?:\/\//i.test(host) ? host : `https://${host}`)),
    );
    if (!isAllowedHost(req, allowed)) {
        return rejectHost();
    }

    const method = req.method.toUpperCase();
    if (SAFE_METHODS.has(method)) return null;

    const url = new URL(req.url);
    const segments = url.pathname.split('/').filter((segment) => segment !== '');
    // Root `/mcp` is the gateway-hosted MCP entry (task 1382): bearer-authenticated, so a cross-site
    // simple request cannot reach it — same exemption as the per-project `/<prefix>/mcp`. Match exact
    // `/mcp` only so `/mcp/<route>` proxied to a project named `mcp` still enforces CSRF.
    if (url.pathname === '/mcp') return null;
    if (segments[1] === 'a2a' || segments[1] === 'mcp') return null;

    const origin = req.headers.get('origin');
    if (origin !== null) {
        // Compare host only: the tunnel terminates TLS, so the browser's Origin is https:// while the
        // loopback listener's req.url is http://. The Host itself was just allowlisted above.
        let originHost: string;
        try {
            const parsed = new URL(origin);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return forbiddenOrigin();
            originHost = parsed.host;
        } catch {
            return forbiddenOrigin();
        }
        return originHost === url.host ? null : forbiddenOrigin();
    }
    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();
    const plainFormPost = SIMPLE_FORM_TYPES.some((type) => contentType.startsWith(type));
    return plainFormPost ? forbiddenOrigin() : null;
}

/** 403 for a cross-origin mutation — names the fix, never echoes the offending origin. */
function forbiddenOrigin(): Response {
    return new Response(
        'Forbidden: cross-origin request refused. Open the Board on the gateway origin, or configure the host in server.gateway.allowedHosts.',
        { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } },
    );
}

/**
 * Loopback families the gateway dials for a local upstream, IPv4 first: a registry-spawned serve
 * binds `127.0.0.1` (`project-start.ts:466`), while a hand-started `spur self serve` binds `localhost`,
 * which Bun resolves to `::1` on macOS. Same both-families rule as `isPortLive`.
 */
const LOOPBACK_FAMILIES = ['127.0.0.1', '::1'] as const;

/** `host:port` authority for a loopback family — an IPv6 literal must be bracketed in URL and Host. */
export function loopbackAuthority(family: string, port: number): string {
    return `${family.includes(':') ? `[${family}]` : family}:${port}`;
}

/**
 * Headers for the loopback upstream: `Host`/`Origin` become the upstream's own origin so the serve's
 * host guard and `csrf()` see a plain same-origin request; `Referer` and hop-by-hop headers go.
 * `authority` is the `host:port` the request is actually sent to, never a fixed family.
 */
export function upstreamRequestHeaders(
    req: Request,
    authority: string,
    forwarded?: { prefix?: string; host?: string },
    options?: { omitSyntheticForwarding?: boolean; forwardedProto?: string },
): Headers {
    // Forwarded identity (1395 R3): the upstream binds loopback, so only a local process can set
    // these, and they are used for the ADVERTISED card URL — never for auth.
    const headers = stripHeaders(req.headers, ['host', 'origin', 'referer', 'x-forwarded-host', 'x-forwarded-prefix']);
    headers.set('host', authority);
    if (options?.omitSyntheticForwarding !== true) {
        const forwardedHost = forwarded?.host ?? req.headers.get('host')?.trim();
        if (forwardedHost !== undefined && forwardedHost !== '') headers.set('x-forwarded-host', forwardedHost);
        if (forwarded?.prefix !== undefined) headers.set('x-forwarded-prefix', forwarded.prefix);
    }
    if (options?.forwardedProto !== undefined) headers.set('x-forwarded-proto', options.forwardedProto);
    if (req.headers.get('origin') !== null) {
        headers.set('origin', `http://${authority}`);
    }
    return headers;
}

function isAgentCardPath(route: string): boolean {
    return route.endsWith('/.well-known/agent-card.json');
}

/** Prefix one root-absolute URL (`/x` → `/<prefix>/x`); `//`, absolute and fragment URLs pass through. */
function rebaseUrl(value: string, prefix: string): string {
    if (!value.startsWith('/') || value.startsWith('//')) return value;
    if (value === prefix || value.startsWith(`${prefix}/`)) return value;
    return `${prefix}${value}`;
}

/** Attributes an HTML document uses to reference something the browser will fetch. */
const URL_ATTRIBUTES = 'href|src|component-url|renderer-url|content|action';

/**
 * Rebase a served HTML document under `/<prefix>/` and declare the base for client code.
 *
 * Deliberately string-level and narrow: root-absolute attribute values plus import-map entries. Inline
 * scripts are never touched — the Board's chunk URLs are already relative (task 1358). Idempotent, so
 * a second pass over an already-rebased document is a no-op.
 */
export function rebaseHtml(
    html: string,
    prefix: string,
    options: { rewrite?: (value: string) => string; replaceBase?: boolean } = {},
): string {
    const rewrite = options.rewrite ?? ((value: string) => rebaseUrl(value, prefix));
    const attributes = new RegExp(`(\\s(?:${URL_ATTRIBUTES})=["'])([^"']*)`, 'g');
    let out = html.replace(attributes, (_all, open: string, path: string) => `${open}${rewrite(path)}`);

    out = out.replace(
        /(<script[^>]+type=["']importmap["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
        (_all, open, body, close) => {
            try {
                const parsed: unknown = JSON.parse(body);
                if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    return `${open}${body}${close}`;
                }
                const rebased = rebaseImportMap(parsed as Record<string, unknown>, prefix, rewrite);
                return `${open}${JSON.stringify(rebased)}${close}`;
            } catch {
                return `${open}${body}${close}`;
            }
        },
    );

    if (out.includes('name="spur-base"')) {
        if (options.replaceBase !== true) return out;
        return out.replace(
            /(<meta name="spur-base" content=")[^"]*(")/i,
            (_all, open: string, close: string) => `${open}${prefix}/${close}`,
        );
    }
    const meta = `<meta name="spur-base" content="${prefix}/">`;
    return /<head(?:\s[^>]*)?>/i.test(out) ? out.replace(/<head(\s[^>]*)?>/i, `<head$1>${meta}`) : `${meta}${out}`;
}

/** Prefix every root-absolute string in an import map, recursing into `imports` and `scopes`. */
function rebaseImportMap(
    map: Record<string, unknown>,
    prefix: string,
    rewrite: (value: string) => string = (value) => rebaseUrl(value, prefix),
): Record<string, unknown> {
    const rebaseMapping = (record: Record<string, unknown>): Record<string, unknown> =>
        Object.fromEntries(
            Object.entries(record).map(([spec, target]) => [
                rewrite(spec),
                typeof target === 'string' ? rewrite(target) : target,
            ]),
        );
    const rebased: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(map)) {
        if (key === 'imports' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
            rebased[key] = rebaseMapping(value as Record<string, unknown>);
            continue;
        }
        if (key === 'scopes' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
            rebased[key] = Object.fromEntries(
                Object.entries(value as Record<string, unknown>).map(([scopeKey, scopeVal]) => [
                    rewrite(scopeKey),
                    scopeVal !== null && typeof scopeVal === 'object' && !Array.isArray(scopeVal)
                        ? rebaseMapping(scopeVal as Record<string, unknown>)
                        : scopeVal,
                ]),
            );
            continue;
        }
        rebased[key] = typeof value === 'string' ? rewrite(value) : value;
    }
    return rebased;
}

/** Rebase a `Location` header under the prefix; protocol-relative and absolute URLs pass through. */
export function rebaseLocation(
    location: string,
    prefix: string,
    rewrite: (value: string) => string = (value) => rebaseUrl(value, prefix),
): string {
    return rewrite(location);
}

/** Rebase a web app manifest's entry points so an installed Board opens under the prefix. */
export function rebaseManifest(
    manifest: string,
    prefix: string,
    rewrite: (value: string) => string = (value) => rebaseUrl(value, prefix),
): string {
    const raw: unknown = JSON.parse(manifest);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return manifest;
    const parsed = raw as Record<string, unknown>;
    for (const key of ['start_url', 'scope', 'id']) {
        const value = parsed[key];
        if (typeof value === 'string') parsed[key] = rewrite(value);
    }
    if (Array.isArray(parsed.icons)) {
        parsed.icons = parsed.icons.map((icon) => {
            if (icon === null || typeof icon !== 'object') return icon;
            const record = icon as Record<string, unknown>;
            return typeof record.src === 'string' ? { ...record, src: rewrite(record.src) } : record;
        });
    }
    return JSON.stringify(parsed);
}

function stripHeaders(headers: Headers, extra: readonly string[] = []): Headers {
    const out = new Headers();
    // RFC 7230 §6.1: strip headers nominated in `Connection` as well as static hop-by-hop headers.
    const nominated = new Set<string>(extra);
    const conn = headers.get('connection');
    if (conn !== null) {
        for (const token of conn.split(',')) {
            const name = token.trim().toLowerCase();
            if (name !== '') nominated.add(name);
        }
    }
    // Preserve multi-value headers (e.g. multiple `Set-Cookie` headers) via append rather than set.
    const setCookies =
        typeof (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === 'function'
            ? (headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
            : [];
    for (const [key, value] of headers) {
        const lower = key.toLowerCase();
        if (HOP_BY_HOP.has(lower) || nominated.has(lower)) continue;
        if (lower === 'set-cookie' && setCookies.length > 0) continue;
        out.append(key, value);
    }
    if (!nominated.has('set-cookie')) {
        for (const cookie of setCookies) {
            out.append('set-cookie', cookie);
        }
    }
    return out;
}

/** True when an upstream fetch failed because nothing was listening on the loopback port. */
function isConnectionRefused(err: unknown): boolean {
    const asRecord = err as { code?: unknown; cause?: { code?: unknown } };
    if (asRecord?.code === 'ECONNREFUSED' || asRecord?.cause?.code === 'ECONNREFUSED') return true;
    const message = err instanceof Error ? err.message : String(err);
    return /ECONNREFUSED|Unable to connect|ConnectionRefused/i.test(message);
}

/** A local upstream that answered on no loopback family, carrying every address the gateway dialed. */
class UnreachableUpstream extends Error {
    constructor(
        readonly dialed: string[],
        readonly reason: string,
    ) {
        super(`no loopback family answered (${dialed.join(', ')}): ${reason}`);
        this.name = 'UnreachableUpstream';
    }
}

/**
 * Build the gateway's `fetch` handler.
 *
 * Composition mirrors the design's `guard → route → proxy → adapt` chain: this task ships the
 * routing and proxy thirds; `guard` and `adapt` are identity here and task 1360 replaces them.
 */
/**
 * Adapt one upstream response for the public origin: rebase `Location`, HTML and the web manifest.
 *
 * Only HTML (and the manifest) is buffered — every other body keeps streaming, so SSE latency is
 * unchanged from the proxy itself.
 */
async function adaptResponse(upstreamRes: Response, prefix: string, rest: string, method: string): Promise<Response> {
    const headers = stripHeaders(upstreamRes.headers, DECODED);
    const location = headers.get('location');
    if (location !== null) {
        headers.set('location', rebaseLocation(location, prefix));
    }
    const contentType = (headers.get('content-type') ?? '').toLowerCase();
    const isHtml = contentType.startsWith('text/html');
    const isManifest = rest.endsWith('site.webmanifest');
    const status = upstreamRes.status;
    const statusText = upstreamRes.statusText;
    if (!isHtml && !isManifest) {
        return new Response(method === 'HEAD' ? null : upstreamRes.body, { status, statusText, headers });
    }
    if (method === 'HEAD' || status === 204 || status === 304) {
        return new Response(null, { status, statusText, headers });
    }
    const body = await upstreamRes.text();
    if (isHtml) {
        return new Response(rebaseHtml(body, prefix), { status, statusText, headers });
    }
    // Non-2xx or non-JSON manifest bodies pass through without throwing a 500 JSON.parse error.
    let adapted = body;
    if (status >= 200 && status < 300 && body.trim() !== '') {
        try {
            adapted = rebaseManifest(body, prefix);
        } catch {
            adapted = body;
        }
    }
    return new Response(adapted, { status, statusText, headers });
}

/** Rewrite one peer-served root URL from the peer's own project prefix to the local alias prefix. */
function peerUrlRewriter(sourcePrefix: string, aliasPrefix: string): (value: string) => string {
    return (value: string) => {
        if (value === sourcePrefix || value.startsWith(`${sourcePrefix}/`)) {
            return `${aliasPrefix}${value.slice(sourcePrefix.length)}`;
        }
        return rebaseUrl(value, aliasPrefix);
    };
}

/** Adapt one peer project response: map the peer's prefix onto the local alias and drop cookies. */
async function adaptPeerResponse(
    upstreamRes: Response,
    prefixes: { sourcePrefix: string; aliasPrefix: string },
    rest: string,
    method: string,
): Promise<Response> {
    const rewrite = peerUrlRewriter(prefixes.sourcePrefix, prefixes.aliasPrefix);
    const headers = stripHeaders(upstreamRes.headers, [...DECODED, 'set-cookie']);
    const location = headers.get('location');
    if (location !== null) {
        headers.set('location', rewrite(location));
    }
    const contentType = (headers.get('content-type') ?? '').toLowerCase();
    const isHtml = contentType.startsWith('text/html');
    const isManifest = rest.endsWith('site.webmanifest');
    const status = upstreamRes.status;
    const statusText = upstreamRes.statusText;
    if (!isHtml && !isManifest) {
        return new Response(method === 'HEAD' ? null : upstreamRes.body, { status, statusText, headers });
    }
    if (method === 'HEAD' || status === 204 || status === 304) {
        return new Response(null, { status, statusText, headers });
    }
    const body = await upstreamRes.text();
    if (isHtml) {
        return new Response(rebaseHtml(body, prefixes.aliasPrefix, { rewrite, replaceBase: true }), {
            status,
            statusText,
            headers,
        });
    }
    let adapted = body;
    if (status >= 200 && status < 300 && body.trim() !== '') {
        try {
            adapted = rebaseManifest(body, prefixes.aliasPrefix, rewrite);
        } catch {
            adapted = body;
        }
    }
    return new Response(adapted, { status, statusText, headers });
}

/**
 * The request handler plus the startup hook only `startGateway` fires (task 1615): keeping the
 * warm out of {@link createGatewayHandler} leaves the many direct handler callers side-effect-free.
 */
export interface GatewayRuntime {
    fetch: (req: Request) => Promise<Response>;
    /** Start every local project that declares an enabled scheduler with jobs; never rejects. */
    warmScheduledProjects(): Promise<void>;
    /** G93 1709: serve one authenticated peer request to a local project route (one hop only). */
    servePeerProject(req: Request, principal: CallerPrincipal): Promise<Response>;
}

/**
 * Build the gateway's `fetch` handler and its startup warm.
 *
 * Composition mirrors the design's `guard → route → proxy → adapt` chain: `gatewayGuard` runs before
 * any routing, `upstreamRequestHeaders` keeps the serve's own host guard and `csrf()` satisfied, and
 * `adaptResponse` rebases what the browser resolves against the public origin.
 */
export function createGatewayRuntime(deps: GatewayDeps): GatewayRuntime {
    const fetchUpstream = deps.fetchUpstream ?? fetch;
    /** One event per occurrence (1384 R1): stamp `ts`, then hand to the injected sink. */
    const emit = (event: Omit<GatewayEvent, 'ts'>): void => {
        deps.onEvent?.({ ...event, ts: new Date().toISOString() });
    };
    const inFlight = new Map<string, Promise<number>>();
    /** Answering loopback family per entry, so a later request does not re-probe a known-dead one. */
    const familyByEntry = new Map<string, (typeof LOOPBACK_FAMILIES)[number]>();
    /**
     * Since-creation counters (1385 R1). Closure-local on purpose: the gateway is stateless and the
     * durable history of what broke lives in each project's event log, so a restart resets these.
     */
    const counters = {
        since: new Date().toISOString(),
        requests: 0,
        status4xx: 0,
        status5xx: 0,
        upstreamRestarts: {} as Record<string, number>,
    };
    const mcpTimes = new Map<number, { calls: number; failures: number; authDenials: number; lastCall: number }>();
    const mcpTotal = { calls: 0, failures: 0, authDenials: 0, lastCall: 0 };
    /**
     * Per-tool `tools/call` counters, incremented for every routed call including a refusal before
     * any upstream, so `calls - failures` is the tool's reachable volume (1446 R3).
     *
     * shortcut: cumulative since handler creation (a restart resets them), not windowed — per-tool
     * per-second buckets only if operators ask for gateway tool rates over time.
     */
    const toolCalls = new Map<string, { calls: number; failures: number; lastCall: number }>();
    const maxMcpWindowSeconds = 7 * 24 * 60 * 60;

    function mcpActivity(since: string | null) {
        const cutoff = since === null ? NaN : Date.parse(since);
        const result = { calls: 0, failures: 0, authDenials: 0, lastCall: 0 };
        for (const sample of Number.isFinite(cutoff) ? mcpTimes.values() : [mcpTotal]) {
            if (Number.isFinite(cutoff) && sample.lastCall < cutoff) continue;
            result.calls += sample.calls;
            result.failures += sample.failures;
            result.authDenials += sample.authDenials;
            result.lastCall = Math.max(result.lastCall, sample.lastCall);
        }
        return { ...result, lastCall: result.calls === 0 ? null : new Date(result.lastCall).toISOString() };
    }

    function countMcp(status: number): void {
        const now = Date.now();
        const second = Math.floor(now / 1000);
        const bucket = mcpTimes.get(second) ?? { calls: 0, failures: 0, authDenials: 0, lastCall: 0 };
        for (const sample of [bucket, mcpTotal]) {
            sample.calls += 1;
            if (status >= 400) sample.failures += 1;
            if (status === 401) sample.authDenials += 1;
            sample.lastCall = now;
        }
        mcpTimes.set(second, bucket);
        for (const key of [...mcpTimes.keys()]) {
            if (key < second - maxMcpWindowSeconds || key > second) {
                mcpTimes.delete(key);
            }
        }
    }

    /** The per-tool counters as `/api/health` reports them: ISO timestamps, never a window. */
    function toolActivity(): Record<string, { calls: number; failures: number; lastCall: string | null }> {
        return Object.fromEntries(
            [...toolCalls].map(([tool, entry]) => [
                tool,
                { calls: entry.calls, failures: entry.failures, lastCall: new Date(entry.lastCall).toISOString() },
            ]),
        );
    }

    /** Registry identity of an entry: path *and* host, so two hosts never share gateway state. */
    function identityKey(entry: ProjectEntry): string {
        return `${entry.host ?? 'localhost'}|${entry.path}`;
    }

    /** Coalesce concurrent first requests onto one start; drop the entry on settle so a later retry re-probes. */
    function ensureUpstream(entry: ProjectEntry): Promise<number> {
        const key = identityKey(entry);
        const running = inFlight.get(key);
        if (running) return running;
        const started = deps.ensureUpstream(entry).then(
            (port) => {
                inFlight.delete(key);
                return port;
            },
            (err: unknown) => {
                inFlight.delete(key);
                throw err;
            },
        );
        inFlight.set(key, started);
        return started;
    }

    async function localEntries(projects?: ProjectEntry[]): Promise<Array<{ entry: ProjectEntry; prefix: string }>> {
        return (projects ?? (await deps.listProjects())).flatMap((entry) => {
            const prefix = resolveProjectPrefix(entry);
            return prefix === null || !isLocalHost(entry.host) ? [] : [{ entry, prefix }];
        });
    }

    /** One project's warm; reports through `emit` only, so its failure never leaves this closure. */
    async function warmScheduledProject(
        entry: ProjectEntry,
        prefix: string,
        loadProjectConfig: NonNullable<GatewayDeps['loadProjectConfig']>,
    ): Promise<void> {
        const started = Date.now();
        try {
            const scheduler = (await loadProjectConfig(entry.path))?.bootstrap?.scheduler;
            if (scheduler?.enabled !== true || !scheduler.jobs?.some((job) => job.enabled !== false)) return;
            await ensureUpstream(entry);
        } catch (err) {
            emit({
                kind: 'upstream.warm',
                outcome: 'failed',
                ms: Date.now() - started,
                name: entry.name,
                prefix,
                reason: err instanceof Error ? err.message : String(err),
            });
            return;
        }
        emit({ kind: 'upstream.warm', outcome: 'ok', ms: Date.now() - started, name: entry.name, prefix });
    }

    /**
     * Startup auto-warm (task 1615): serves spawn lazily on the first request, so a project whose
     * serve stopped overnight missed every cron tick until someone opened its Board. Start each local
     * project whose `bootstrap.scheduler` is enabled with jobs; everything else stays lazy. Goes
     * through the same `ensureUpstream` as a request, so a request racing the warm coalesces onto one
     * start. Never rejects — `startGateway` fires it with `void` — and one project's failure (config
     * read or start) never stops its neighbours.
     */
    async function warmScheduledProjects(): Promise<void> {
        const loadProjectConfig = deps.loadProjectConfig;
        if (loadProjectConfig === undefined) return;
        let locals: Awaited<ReturnType<typeof localEntries>>;
        try {
            locals = await localEntries();
        } catch (err) {
            // No project to name: the registry read itself failed.
            emit({
                kind: 'upstream.warm',
                outcome: 'failed',
                reason: err instanceof Error ? err.message : String(err),
            });
            return;
        }
        // One iterator shared by the workers: each pulls its next project before awaiting, so no two share one.
        const queue = locals.values();
        const worker = async (): Promise<void> => {
            for (const { entry, prefix } of queue) {
                await warmScheduledProject(entry, prefix, loadProjectConfig);
            }
        };
        await Promise.all(Array.from({ length: Math.min(WARM_CONCURRENCY, locals.length) }, worker));
    }

    /** The one since-creation snapshot projection: `/api/health` and the root page report the same numbers. */
    function counterSnapshot(): GatewayIndexRouting {
        return { ...counters, upstreamRestarts: { ...counters.upstreamRestarts } };
    }

    /** Keep only the display-safe namespace rows the registry's discovery projection carries. */
    function namespaceRows(projects: unknown[]): GatewayIndexNamespace[] {
        return projects.flatMap((project) => {
            if (typeof project !== 'object' || project === null) return [];
            const value = project as Record<string, unknown>;
            if (typeof value.name !== 'string' || typeof value.prefix !== 'string') return [];
            return [
                {
                    name: value.name,
                    prefix: value.prefix,
                    namespace: typeof value.namespace === 'string' ? value.namespace : null,
                },
            ];
        });
    }

    /** Reason and remedy only: internal exception text never reaches the page (1442 R1). */
    function diagnosticRows(items: unknown[]): GatewayIndexDiagnostic[] {
        return items.flatMap((item) => {
            if (typeof item !== 'object' || item === null) return [];
            const value = item as Record<string, unknown>;
            if (typeof value.name !== 'string' || typeof value.reason !== 'string') return [];
            return [
                {
                    name: value.name,
                    reason: value.reason,
                    remedy: typeof value.remedy === 'string' ? value.remedy : '',
                },
            ];
        });
    }

    /** The root page's gateway-MCP block: state, credential presence, namespaces, diagnostics. */
    async function mcpIndexSnapshot(entries: ProjectEntry[]): Promise<GatewayIndexMcp> {
        const auth = deps.mcpAuth ?? { envName: '', tokenPresent: false };
        if (deps.mcp === undefined) return { enabled: false, auth, namespaces: [], diagnostics: [] };
        try {
            const extras = await mcpRegistry.discoverExtras(entries);
            return {
                enabled: true,
                auth,
                namespaces: namespaceRows(extras.projects),
                diagnostics: diagnosticRows(extras.diagnostics),
            };
        } catch {
            // A discovery failure must never cost the operator the page: cards and counters stay.
            return { enabled: true, auth, namespaces: [], diagnostics: [], unavailable: true };
        }
    }

    /**
     * Liveness for one entry (K47 R11): a local entry is running only while its loopback port
     * answers — a nonzero registry port is registry state, not a serve. A remote entry cannot be
     * probed from this machine, so it keeps its registry state and the card labels it Remote.
     */
    async function isLive(entry: ProjectEntry): Promise<boolean> {
        if (!entry.port || entry.port <= 0) return false;
        if (!isLocalHost(entry.host)) return true;
        return isPortLive(entry.port, 200);
    }

    /** Liveness for many entries in one probe round: N stopped projects cost ~200 ms, not N × 200 ms. */
    async function liveness(entries: ProjectEntry[]): Promise<Map<string, boolean>> {
        const results = await Promise.all(entries.map((entry) => isLive(entry)));
        return new Map(entries.map((entry, i) => [identityKey(entry), results[i] ?? false]));
    }

    async function health(
        known: Array<{ entry: ProjectEntry; prefix: string }>,
        mcpSince: string | null,
        detail: boolean,
    ): Promise<Response> {
        if (!detail) return Response.json({ ok: true, gateway: true, port: deps.port });
        const live = await liveness(known.map(({ entry }) => entry));
        return Response.json({
            ok: true,
            gateway: true,
            port: deps.port,
            projects: known.map(({ entry, prefix }) => ({
                name: entry.name,
                prefix,
                // K47 R11: the same probe the cards render, so the two surfaces never disagree.
                running: live.get(identityKey(entry)) === true,
            })),
            // 1385 R2: additive — `isGatewayAnswering`/`probeGatewayPort` read only `gateway`.
            counters: counterSnapshot(),
            ...(deps.mcp === undefined
                ? {}
                : {
                      mcp: { enabled: true, auth: deps.mcpAuth ?? { envName: '', tokenPresent: false } },
                      mcpActivity: { ...mcpActivity(mcpSince), byTool: toolActivity() },
                  }),
        });
    }

    async function index(): Promise<Response> {
        const entries = await deps.listProjects();
        const live = await liveness(entries);
        const collisionsMap = findPrefixCollisions(entries);
        const collisions: GatewayIndexCollision[] = [...collisionsMap.entries()].map(([prefix, names]) => ({
            prefix,
            names,
        }));
        const projects = entries.flatMap<GatewayIndexProject>((entry) => {
            const running = live.get(identityKey(entry)) === true;
            if (!isLocalHost(entry.host)) return [{ entry, prefix: null, live: running }];
            const prefix = resolveProjectPrefix(entry);
            if (prefix === null) return [];
            const collisionWith = collisionsMap.get(prefix);
            return [{ entry, prefix, live: running, ...(collisionWith ? { collisionWith } : {}) }];
        });
        const imported = (await importedProjectRows(entries)).map<GatewayIndexProject>((row) => ({
            entry: {
                name: row.alias,
                path: `peer:${row.peerId}:${row.sourcePrefix}`,
                host: 'localhost',
                port: 0,
                prefix: row.prefix,
            },
            prefix: row.prefix,
            live: row.available,
            imported: true,
            origin: row.peerName,
            sourceName: row.sourceName,
            peerState: row.state,
            ...(row.unavailableReason !== undefined ? { unavailableReason: row.unavailableReason } : {}),
            ...(row.missingSince !== undefined ? { missingSince: row.missingSince } : {}),
        }));
        let peers: GatewayIndexPeerSummary[] = [];
        if (deps.env !== undefined) {
            try {
                peers = readPeersFile(deps.env).peers.map((peer) => ({
                    name: peer.name,
                    available: peer.sync?.available !== false,
                    ...(peer.sync?.lastSuccessAt !== undefined ? { lastSuccessAt: peer.sync.lastSuccessAt } : {}),
                    ...(peer.sync?.lastAttemptAt !== undefined ? { lastAttemptAt: peer.sync.lastAttemptAt } : {}),
                    consecutiveFailures: peer.sync?.consecutiveFailures ?? 0,
                }));
            } catch {
                peers = [];
            }
        }
        // Sampled at render time from the current process — no polling, no persistence (ADR-151).
        return new Response(
            renderGatewayIndex({
                port: deps.port,
                edge: deps.edge,
                projects: [...projects, ...imported],
                mcp: await mcpIndexSnapshot(entries),
                routing: counterSnapshot(),
                peers,
                collisions,
            }),
            {
                status: 200,
                headers: {
                    'content-type': 'text/html; charset=utf-8',
                    'cache-control': 'no-store',
                },
            },
        );
    }

    /** Dial the project's loopback listener, remembering the family that answers. */
    async function dialUpstream(
        key: string,
        port: number,
        attempt: (authority: string) => Promise<Response>,
    ): Promise<Response> {
        const cached = familyByEntry.get(key);
        const families = cached === '::1' ? ([cached, '127.0.0.1'] as const) : LOOPBACK_FAMILIES;
        const dialed: string[] = [];
        let lastError: unknown = null;
        for (const family of families) {
            const authority = loopbackAuthority(family, port);
            dialed.push(authority);
            try {
                const response = await attempt(authority);
                familyByEntry.set(key, family);
                return response;
            } catch (err) {
                if (!isConnectionRefused(err)) throw err;
                lastError = err;
            }
        }
        const message = lastError instanceof Error ? lastError.message : String(lastError);
        throw new UnreachableUpstream(dialed, message);
    }

    async function proxy(
        req: Request,
        entry: ProjectEntry,
        prefix: string,
        rest: string,
        search: string,
        options?: {
            omitSyntheticForwarding?: boolean;
            forwardedProto?: string;
            /** Replace inbound credentials with a credential for the local upstream. */
            replaceCredential?: string | null;
            /** The caller behind `replaceCredential`: the upstream narrows that credential to its scopes. */
            delegate?: CallerPrincipal;
        },
    ): Promise<Response> {
        const key = identityKey(entry);
        // Buffered once so a body survives the family fallback: a streamed body is consumed by the
        // first attempt, and re-sending it empty would be a wrong-but-successful write.
        const body = req.method === 'GET' || req.method === 'HEAD' ? null : new Uint8Array(await req.arrayBuffer());
        /** The authority the client dialed, so a card can advertise the stable gateway URL (1395 R3). */
        const gatewayAuthority = req.headers.get('host')?.trim() ?? `localhost:${deps.port}`;

        const dial = (port: number): Promise<Response> =>
            dialUpstream(key, port, async (authority) => {
                const target = `http://${authority}${rest === '' ? '/' : rest}${search}`;
                const init: RequestInit = {
                    method: req.method,
                    headers: (() => {
                        const headers = upstreamRequestHeaders(
                            req,
                            authority,
                            { prefix, host: gatewayAuthority },
                            options?.omitSyntheticForwarding === true || options?.forwardedProto !== undefined
                                ? {
                                      ...(options.omitSyntheticForwarding === true
                                          ? { omitSyntheticForwarding: true }
                                          : {}),
                                      ...(options.forwardedProto !== undefined
                                          ? { forwardedProto: options.forwardedProto }
                                          : {}),
                                  }
                                : undefined,
                        );
                        if (options?.replaceCredential !== undefined) {
                            headers.delete('authorization');
                            headers.delete('cookie');
                            if (options.replaceCredential !== null) {
                                headers.set('authorization', options.replaceCredential);
                            }
                            if (options.delegate !== undefined) {
                                headers.set(DELEGATED_SCOPES_HEADER, options.delegate.scopes.join(','));
                                headers.set(DELEGATED_CALLER_HEADER, options.delegate.callerId);
                            }
                        }
                        return headers;
                    })(),
                    redirect: 'manual',
                    signal: req.signal,
                };
                if (body !== null) init.body = body;
                const upstreamRes = await fetchUpstream(target, init);
                return adaptResponse(upstreamRes, prefix, rest, req.method);
            });

        const ensureStarted = Date.now();
        let port: number;
        try {
            port = await ensureUpstream(entry);
            emit({ kind: 'upstream.ensure', outcome: 'ok', ms: Date.now() - ensureStarted, name: entry.name, prefix });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            emit({
                kind: 'upstream.ensure',
                outcome: 'failed',
                ms: Date.now() - ensureStarted,
                name: entry.name,
                prefix,
                reason: message,
            });
            return new Response(
                `Gateway could not start project "${entry.name}": ${message}\nLog: ${entry.path}/${GATEWAY_START_LOG}\n`,
                { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } },
            );
        }

        try {
            return await dial(port);
        } catch (err) {
            if (!(err instanceof UnreachableUpstream)) throw err;
            const replayable = req.method === 'GET' || req.method === 'HEAD';
            if (!replayable) {
                return unreachable(
                    entry,
                    prefix,
                    err,
                    'the request body cannot be replayed, so no restart was attempted.',
                );
            }
            // The adopted port went away between adoption and the request: one fresh start, then give up.
            inFlight.delete(key);
            familyByEntry.delete(key);
            // Keyed by prefix: registry names are not unique (the same project may be registered twice).
            counters.upstreamRestarts[prefix] = (counters.upstreamRestarts[prefix] ?? 0) + 1;
            emit({ kind: 'upstream.restart', name: entry.name, prefix });
            let retried: number;
            try {
                retried = await ensureUpstream(entry);
            } catch (retryErr) {
                const message = retryErr instanceof Error ? retryErr.message : String(retryErr);
                return new Response(
                    `Gateway could not restart project "${entry.name}": ${message}\nLog: ${entry.path}/${GATEWAY_START_LOG}\n`,
                    { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } },
                );
            }
            try {
                return await dial(retried);
            } catch (retryErr) {
                if (!(retryErr instanceof UnreachableUpstream)) throw retryErr;
                return unreachable(entry, prefix, retryErr);
            }
        }
    }

    /** 502 naming the entry identity, every dialed loopback address, and the serve spawn log. */
    function unreachable(entry: ProjectEntry, prefix: string, err: UnreachableUpstream, note?: string): Response {
        emit({ kind: 'proxy.unreachable', name: entry.name, prefix, dialed: [...err.dialed], reason: err.reason });
        const host = entry.host ?? 'localhost';
        return new Response(
            `Gateway could not reach project "${entry.name}" (${host}) at ${err.dialed.join(', ')}: ${err.reason}\n` +
                (note === undefined ? '' : `${note}\n`) +
                `Log: ${entry.path}/${GATEWAY_START_LOG}\n`,
            { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } },
        );
    }

    /** Imported rows after local declarations win conflicts (1709 R3); env-less callers see none. */
    async function importedProjectRows(registered: ProjectEntry[]): Promise<ImportedProjectRow[]> {
        if (deps.env === undefined) return [];
        return resolveImportedAgainstLocal(readImportedProjection(deps.env).projects, registered);
    }

    /** 409 for a lifecycle action aimed at an imported peer project: control stays on the peer. */
    function importedLifecycleRefusal(body: Record<string, unknown>): Response | null {
        if (deps.env === undefined) return null;
        const identifiers = ['path', 'host', 'name']
            .map((key) => body[key])
            .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
            .map((value) => value.trim());
        if (identifiers.length === 0) return null;
        let rows: ImportedProjectRow[];
        try {
            rows = readImportedProjection(deps.env).projects;
        } catch {
            return null;
        }
        const hit = rows.find((row) =>
            identifiers.some(
                (id) =>
                    id === row.alias ||
                    id === row.prefix ||
                    id === row.peerName ||
                    id === importedProjectRoutePrefix(row.peerName, row.sourcePrefix) ||
                    id === `peer:${row.peerId}:${row.sourcePrefix}`,
            ),
        );
        if (hit === undefined) return null;
        return Response.json(
            {
                ok: false,
                code: 'IMPORTED_PROJECT',
                error: `Imported project "${hit.alias}" belongs to peer "${hit.peerName}"; start, stop or remove it on ${hit.peerName}.`,
            },
            { status: 409 },
        );
    }

    /** Sanitized peer error: always names the peer, never carries the peer's raw credential refusal. */
    function peerError(status: number, message: string, json: boolean, code: string): Response {
        return json
            ? Response.json({ error: { code, message } }, { status })
            : new Response(`${message}\n`, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    function importedUnavailableResponse(rows: ImportedProjectRow[]): Response {
        const row = rows[0];
        const peers = [...new Set(rows.map((item) => item.peerName))].join(', ');
        const message =
            row?.unavailableReason === 'alias-ambiguous'
                ? `Imported prefix "${row?.prefix ?? ''}" is ambiguous between peers "${peers}"; re-pair one with a distinct --name before using it`
                : row?.unavailableReason === 'entry-missing'
                  ? `Peer "${row?.peerName ?? peers}" no longer lists imported project "${row?.alias ?? ''}"; it stays unavailable until the peer reports it again or it is dropped after seven days`
                  : `Peer "${row?.peerName ?? peers}" is unavailable for imported project "${row?.alias ?? ''}"; the gateway is retrying it (re-pair with spur projects pair --host ${row?.peerName ?? peers} if it stays down)`;
        return peerError(503, message, false, 'PEER_UNAVAILABLE');
    }

    function malformedPath(): Response {
        return new Response('Malformed request path\n', {
            status: 400,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
    }

    async function handleImportedRequest(
        req: Request,
        row: ImportedProjectRow,
        rest: string,
        search: string,
        method: string,
        pathname: string,
    ): Promise<Response> {
        // G93 1706: the Board sign-in session stays on the local gateway origin. The peer listener
        // never serves sign-in or accepts cookies, so `/api/session` is handled here for the alias.
        const route = decodePeerRoute(rest);
        if (route === null) return malformedPath();
        if (route === '/api/session' && (method === 'POST' || method === 'DELETE')) {
            const ingress = ingressFacts(req);
            const input = {
                request: req,
                env: authEnv,
                tokenEnv: gatewayTokenEnv,
                local: ingress.local,
                targetProject: null,
                clientIdentity: ingress.client,
                publicHttps: requestUsesHttps(req),
            };
            return method === 'POST' ? handleBoardSessionPost(input) : handleBoardSessionDelete(input);
        }
        const jsonApi = isApiPath(route);
        const required = peerRouteScope(route);
        let principal: CallerPrincipal | null = null;
        let proxyAuthenticated = false;
        let stillAuthorized = () => true;
        // R4: everything but the static Board shell is authorized here, before the peer credential is
        // used. Unlike a local project, the peer cannot check this caller, so MCP and A2A take a bearer
        // with the route's scope: no `localApi: warn` fallback, and no cookie except to read an Agent
        // Card, which the Board's own inspector does.
        if (jsonApi || required !== 'api') {
            const session = jsonApi || (method === 'GET' && isAgentCardPath(route));
            const authorize = () => apiAuthOutcome(req, pathname, null, localApiPolicy, required, session, jsonApi);
            const { outcome, proxyCredential } = authorize();
            if (!outcome.allowed) return apiDenial(outcome, required);
            if (outcome.principal?.projects !== undefined) {
                return apiDenial({ allowed: false, principal: null, reason: 'project-forbidden', status: 403 });
            }
            recordApiDeprecation(outcome, pathname);
            principal = outcome.principal;
            proxyAuthenticated = proxyCredential !== undefined;
            stillAuthorized = () => authorize().outcome.allowed;
        }
        let peer: ReturnType<typeof readPeersFile>['peers'][number] | undefined;
        try {
            peer = readPeersFile(deps.env ?? {}).peers.find((entry) => entry.id === row.peerId);
        } catch {
            peer = undefined;
        }
        if (peer === undefined) {
            return peerError(
                409,
                `Imported project "${row.alias}" is no longer paired with peer "${row.peerName}"`,
                jsonApi,
                'PEER_UNPAIRED',
            );
        }
        if (!(peer.scopes as readonly string[]).includes(required)) {
            return peerError(
                403,
                `Peer "${row.peerName}" is not granted the "${required}" scope required to open imported project "${row.alias}"; pair with --scope ${required} on both machines`,
                jsonApi,
                'PEER_SCOPE_REQUIRED',
            );
        }
        const host = peer.host.trim();
        const authority = `${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${peer.port}`;
        const target = `https://${authority}${row.sourcePrefix}${rest === '' ? '/' : rest}${search}`;
        const body = method === 'GET' || method === 'HEAD' ? null : new Uint8Array(await req.arrayBuffer());
        // Replace the local credential set: no local bearer, cookie or forwarding metadata reaches the peer.
        const headers = stripHeaders(req.headers, [
            'host',
            'origin',
            'referer',
            'authorization',
            'cookie',
            DELEGATED_SCOPES_HEADER,
            DELEGATED_CALLER_HEADER,
            ...FORWARDING_HEADER_NAMES,
        ]);
        headers.set('host', authority);
        headers.set('origin', `https://${authority}`);
        headers.set('authorization', `Bearer ${peer.outboundToken}`);
        // The pair may hold more than this caller does; the peer narrows its grant to these scopes.
        if (principal !== null && principal.legacyOperator !== true && principal.anonymous !== true) {
            headers.set(DELEGATED_SCOPES_HEADER, principal.scopes.join(','));
        }
        const init: RequestInit = { method, headers, redirect: 'manual', signal: req.signal };
        if (body !== null) init.body = body;
        let upstreamRes: Response;
        try {
            upstreamRes = await pinnedFetch(peer.certificate, target, init, deps.pinnedFetchImpl ?? fetch, {
                redirect: 'manual',
            });
        } catch {
            return peerError(
                502,
                `Peer "${row.peerName}" is unreachable for imported project "${row.alias}"; check the pairing with spur projects pair --host ${row.peerName}`,
                jsonApi,
                'PEER_UNREACHABLE',
            );
        }
        if (upstreamRes.status === 401) {
            await upstreamRes.body?.cancel().catch(() => {});
            return peerError(
                502,
                `Peer "${row.peerName}" refused the gateway credential for imported project "${row.alias}" (the pair expired or was revoked); re-pair with spur projects pair --host ${row.peerName}`,
                jsonApi,
                'PEER_CREDENTIAL_REFUSED',
            );
        }
        const adapted = await adaptPeerResponse(
            upstreamRes,
            { sourcePrefix: row.sourcePrefix, aliasPrefix: row.prefix },
            rest,
            method,
        );
        if (proxyAuthenticated) {
            adapted.headers.set('x-spur-board-auth', 'proxy');
            adapted.headers.set('cache-control', 'private, no-store');
        }
        return guardEventStream(adapted, stillAuthorized);
    }

    /**
     * Resolve the entry a lifecycle request names, refusing what this gateway cannot act on.
     * Returns a Response on refusal, or the resolved local entry.
     */
    async function resolveLifecycleTarget(body: {
        path?: unknown;
        host?: unknown;
    }): Promise<{ entry: ProjectEntry } | { response: Response }> {
        if (typeof body.path !== 'string' || body.path.trim() === '') {
            return { response: Response.json({ ok: false, error: 'Project path is required' }, { status: 400 }) };
        }
        const host = typeof body.host === 'string' && body.host.trim() !== '' ? body.host.trim() : undefined;
        const entries = await deps.listProjects();
        // Prefer a local entry when the path is registered twice (the CLI's lookup order): the
        // lifecycle is local-only, so a same-path remote row must never shadow the local one.
        const byPath = entries.filter(
            (candidate) =>
                candidate.path === body.path &&
                (host === undefined || (candidate.host?.trim() || 'localhost').toLowerCase() === host.toLowerCase()),
        );
        const match = byPath.find((candidate) => isLocalHost(candidate.host)) ?? byPath[0];
        if (match === undefined) {
            return { response: Response.json({ ok: false, error: 'Project not found' }, { status: 404 }) };
        }
        if (!isLocalHost(match.host)) {
            return {
                response: Response.json(
                    {
                        ok: false,
                        error: `Lifecycle control is local-only: "${match.name}" is registered on ${match.host}. Stop or start that serve on ${match.host}.`,
                    },
                    { status: 409 },
                ),
            };
        }
        return { entry: match };
    }

    /**
     * `POST /api/projects/{start,stop,restart}` (K47 R13): one guarded lifecycle surface that reuses
     * the same services as the CLI. Start goes through the closure's in-flight map, so a click and an
     * in-flight proxied request still cost one `ensureUpstream` call.
     */
    async function projectLifecycle(
        req: Request,
        action: 'start' | 'stop' | 'restart',
        principal: { projects?: readonly string[] } | null,
    ): Promise<Response> {
        if (req.method.toUpperCase() !== 'POST') {
            return new Response('Method Not Allowed\n', { status: 405, headers: { allow: 'POST' } });
        }
        if (action !== 'start' && deps.stopProject === undefined) {
            return Response.json({ ok: false, error: 'Project lifecycle control is not configured' }, { status: 501 });
        }
        let body: { path?: unknown; host?: unknown; name?: unknown };
        try {
            body = (await req.json()) as { path?: unknown; host?: unknown; name?: unknown };
        } catch {
            return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
        }
        const lifecycleRefusal = importedLifecycleRefusal(body as Record<string, unknown>);
        if (lifecycleRefusal !== null) return lifecycleRefusal;
        const target = await resolveLifecycleTarget(body);
        if ('response' in target) return target.response;
        const { entry } = target;
        if (!principalAllowsProject(principal, entry.path)) {
            return Response.json(
                { ok: false, error: 'caller credential is not permitted for the requested project' },
                { status: 403 },
            );
        }
        try {
            if (action !== 'start') {
                const stopped = await deps.stopProject?.(entry);
                if (stopped === undefined || !stopped.stopped) {
                    return Response.json(
                        { ok: false, error: stopped?.reason ?? `Refused to stop project "${entry.name}"` },
                        { status: 409 },
                    );
                }
                const key = identityKey(entry);
                inFlight.delete(key);
                familyByEntry.delete(key);
                if (action === 'stop') return Response.json({ ok: true });
            }
            const port = await ensureUpstream(entry);
            return Response.json({ ok: true, port });
        } catch (err) {
            return Response.json(
                { ok: false, error: err instanceof Error ? err.message : String(err) },
                { status: 500 },
            );
        }
    }

    async function removeProject(req: Request, principal: { projects?: readonly string[] } | null): Promise<Response> {
        if (req.method.toUpperCase() !== 'POST') {
            return new Response('Method Not Allowed\n', { status: 405, headers: { allow: 'POST' } });
        }
        if (!deps.removeProject) {
            return Response.json({ ok: false, error: 'Project removal is not configured' }, { status: 501 });
        }
        let body: { path?: unknown; host?: unknown };
        try {
            body = (await req.json()) as { path?: unknown; host?: unknown };
        } catch {
            return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
        }
        const importedRefusal = importedLifecycleRefusal(body as Record<string, unknown>);
        if (importedRefusal !== null) return importedRefusal;
        if (typeof body.path !== 'string' || body.path.trim() === '') {
            return Response.json({ ok: false, error: 'Project path is required' }, { status: 400 });
        }
        if (!principalAllowsProject(principal, body.path)) {
            return Response.json(
                { ok: false, error: 'caller credential is not permitted for the requested project' },
                { status: 403 },
            );
        }
        const host = typeof body.host === 'string' && body.host.trim() !== '' ? body.host.trim() : undefined;
        try {
            const removed = await deps.removeProject(body.path, host);
            if (!removed) {
                return Response.json({ ok: false, error: 'Project not found' }, { status: 404 });
            }
            return Response.json({ ok: true });
        } catch (err) {
            return Response.json(
                { ok: false, error: err instanceof Error ? err.message : String(err) },
                { status: 500 },
            );
        }
    }

    /**
     * Route table for the gateway's MCP surface (task 1383 R1/R2): every local project's prefix,
     * namespace and exposed workflow tools, recomputed per call so listing never starts a
     * project and no cache can go stale.
     */
    async function mcpRoutes(fs: FileSystem, entries?: ProjectEntry[]): Promise<GatewayMcpRoute[]> {
        const locals = await localEntries(entries);
        return Promise.all(
            locals.map(async ({ entry, prefix }) => {
                const { namespace } = await resolveMcpNamespace({
                    configured: deps.projectMcpNamespace,
                    projectRoot: entry.path,
                    fs,
                });
                const resolved =
                    namespace === null
                        ? { workflowTools: [], manifestTools: [] }
                        : await resolveProjectMcpTools({
                              cwd: entry.path,
                              config: (await deps.loadProjectConfig?.(entry.path)) ?? null,
                              namespace,
                              fs,
                          });
                return {
                    entry,
                    prefix,
                    namespace,
                    tools: [
                        ...resolved.workflowTools.map((tool) => ({
                            ...workflowToolDescriptor(tool),
                            origin: 'workflow' as const,
                        })),
                        ...resolved.manifestTools.map((tool) => ({
                            ...manifestToolDescriptor(tool),
                            origin: 'manifest' as const,
                            ...(tool.effect !== undefined ? { effect: tool.effect } : {}),
                        })),
                    ],
                };
            }),
        );
    }

    /** Namespaces claimed by 2+ local projects (task 1383 R2): ambiguous, so their tools are withheld. */
    function collidingNamespaces(routes: GatewayMcpRoute[]): Map<string, string[]> {
        const byNamespace = new Map<string, string[]>();
        for (const route of routes) {
            if (route.namespace === null) continue;
            const names = byNamespace.get(route.namespace) ?? [];
            names.push(route.entry.name);
            byNamespace.set(route.namespace, names);
        }
        return new Map([...byNamespace].filter(([, names]) => names.length > 1));
    }

    /** A `tools/call` refusal: `reason` is a stable code, so the event never carries request data. */
    class McpCallRefusal extends Error {
        constructor(
            message: string,
            readonly reason: string,
            readonly prefix?: string,
            readonly entry?: ProjectEntry,
            readonly status?: number,
        ) {
            super(message);
            this.name = 'McpCallRefusal';
        }
    }

    /** A tool error names the cause and the remedy; it never carries a token value (task 1383 R5). */
    function toolError(message: string, reason: string, prefix?: string, entry?: ProjectEntry, status?: number): Error {
        return new McpCallRefusal(message, reason, prefix, entry, status);
    }

    /** G93 1705: a project-limited API caller may control only its allowed project paths. */
    function principalAllowsProject(
        principal: { projects?: readonly string[] } | null | undefined,
        projectPath: string,
    ): boolean {
        const projects = principal?.projects;
        if (projects === undefined) return true;
        const identity = normalizeProjectPath(projectPath);
        return projects.some((candidate) => normalizeProjectPath(candidate) === identity);
    }

    /** G93 1704: a project-limited caller may reach only its resolved allowed projects. */
    function callerAllowedProject(meta: GatewayMcpRequestMeta | undefined, entry: ProjectEntry): boolean {
        const projects = meta?.principal?.projects;
        if (projects === undefined) return true;
        const identity = normalizeProjectPath(entry.path);
        return projects.some((candidate) => normalizeProjectPath(candidate) === identity);
    }

    /** True when the principal is a scoped caller credential (not the operator, not anonymous). */
    function isScopedPrincipal(principal: GatewayMcpRequestMeta['principal']): boolean {
        return principal != null && principal.anonymous !== true && principal.legacyOperator !== true;
    }

    /** The shared manifest policy consumes the verified principal's scopes (default none). */
    function manifestPolicyPrincipal(principal: GatewayMcpRequestMeta['principal']) {
        if (principal == null) return principal;
        return { ...principal, scopes: principal.scopes ?? [] };
    }

    /** Stable refusal text for one manifest authorization decision; never carries caller arguments. */
    function manifestDenialText(
        name: string,
        decision: Extract<ReturnType<typeof authorizeManifestTool>, { allowed: false }>,
    ): string {
        if (decision.reason === 'project_forbidden') {
            return 'caller credential is not permitted for the requested project';
        }
        if (decision.reason === 'missing_effect') {
            return `tool "${name}" has no delegated manifest effect`;
        }
        return `tool "${name}" requires the ${decision.requiredScope} scope`;
    }

    /** B94 1716 R1: root manifest discovery needs mcp:read and the exact effect + project policy. */
    function manifestDiscoveryAllowed(
        effect: ManifestEffect | undefined,
        meta: GatewayMcpRequestMeta | undefined,
        targetProject: string,
    ): boolean {
        const principal = meta?.principal;
        if (!isScopedPrincipal(principal)) return true;
        if (!(principal?.scopes ?? []).includes('mcp:read')) return false;
        return authorizeManifestTool({
            effect,
            principal: manifestPolicyPrincipal(principal),
            targetProject,
        }).allowed;
    }

    /** Strip internal routing metadata before a route tool reaches the public descriptor shape. */
    function publicRouteTool(tool: GatewayMcpRoute['tools'][number]): McpGatewayTool {
        const { origin: _origin, effect: _effect, ...descriptor } = tool;
        return descriptor;
    }

    /** Pre-warm audit attribution: the verified caller, never a caller-supplied actor header. */
    function verifiedCallerId(meta: GatewayMcpRequestMeta | undefined): string | null {
        const principal = meta?.principal;
        if (principal != null && principal.anonymous !== true && principal.legacyOperator !== true) {
            return principal.callerId;
        }
        return meta?.actor != null && ACTOR_SHAPE.test(meta.actor) ? meta.actor : null;
    }

    /** The project answered these itself, so its dispatcher already wrote the ledger row. */
    const PROJECT_RECORDED_REASONS = new Set(['upstream-refused', 'upstream-no-result']);

    /** `X-Spur-Actor`'s bound charset, re-checked here before it becomes an upstream header (1446 R3). */
    const ACTOR_SHAPE = /^[A-Za-z0-9._:@-]{1,64}$/;

    /**
     * Task 1656 R1: which protocol surface a proxied project path exposes before forwarding.
     * Public A2A card discovery (GET of the card document) stays open — read-only metadata.
     */
    function forwardedSurface(rest: string, method: string): ExposedSurface | null {
        if (rest === '/mcp' || rest.startsWith('/mcp/')) return 'mcp';
        if (!(rest === '/a2a' || rest.startsWith('/a2a/'))) return null;
        if (method === 'GET' && rest.endsWith('/.well-known/agent-card.json')) return null;
        return 'a2a';
    }

    /** Effective target-project exposure check; a refusal is a 403 naming the config remedy. */
    async function forwardingRefusal(entry: ProjectEntry, surface: ExposedSurface): Promise<Response | null> {
        let config: SpurConfig | null = null;
        try {
            config = deps.loadProjectConfig === undefined ? null : await deps.loadProjectConfig(entry.path);
        } catch {
            config = null;
        }
        const violation = forwardingExposureViolation({
            surface,
            projectName: entry.name,
            config,
            env: getEnvVars(),
        });
        if (violation === null) return null;
        emit({
            kind: 'guard.exposure',
            name: entry.name,
            prefix: resolveProjectPrefix(entry) ?? undefined,
            reason: 'unsafe-exposure',
        });
        return new Response(`${violation}\n`, {
            status: 403,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
    }

    /** Resolve one `tools/call` to its project server and forward it unchanged (task 1383 R3). */
    async function routeTool(
        name: string,
        args: Record<string, unknown>,
        meta?: GatewayMcpRequestMeta,
    ): Promise<unknown> {
        const fs = createNodeFileSystem();
        const routes = await mcpRoutes(fs);
        const collisions = collidingNamespaces(routes);

        let target: GatewayMcpRoute | undefined;
        let forwarded = args;
        const isBuiltin = (deps.builtinTools?.() ?? []).some((tool) => tool.name === name);
        if (isBuiltin) {
            const requested = typeof args.project === 'string' ? args.project.trim() : '';
            if (requested === '') {
                throw toolError(
                    `tool "${name}" needs a "project" argument naming a registered project (spur projects list)`,
                    'missing-project',
                );
            }
            // Agents know their cwd, not the registered name, so a filesystem path selects too.
            const requestedPath = /^[/~]/.test(requested) ? normalizeProjectPath(requested) : null;
            const matches = routes.filter(
                (route) =>
                    route.entry.name === requested ||
                    route.prefix === `/${requested.replace(/^\//, '')}` ||
                    (requestedPath !== null && normalizeProjectPath(route.entry.path) === requestedPath),
            );
            if (matches.length === 0) {
                const known = routes.map((route) => route.entry.name).join(', ') || '(none registered)';
                throw toolError(
                    `unknown project "${requested}" for tool "${name}"; registered projects: ${known}`,
                    'unknown-project',
                );
            }
            if (matches.length > 1) {
                throw toolError(
                    `project "${requested}" is ambiguous for tool "${name}": ${matches
                        .map((route) => route.entry.name)
                        .join(' and ')}; call it by its registered name`,
                    'ambiguous-project',
                );
            }
            target = matches[0];
            // The upstream expects the tool's own arguments only (R3).
            const { project: _project, ...rest } = args;
            forwarded = rest;
        } else {
            const owners = routes.filter((route) => route.tools.some((tool) => tool.name === name));
            const colliding = owners.filter((route) => route.namespace !== null && collisions.has(route.namespace));
            if (colliding.length > 0) {
                const names = colliding.map((route) => route.entry.name).join(' and ');
                throw toolError(
                    `tool "${name}" is not callable: its namespace "${colliding[0]?.namespace ?? ''}" is claimed by ${names}; give one project a distinct plugin manifest name`,
                    'namespace-collision',
                    colliding[0]?.prefix,
                );
            }
            if (owners.length === 0) {
                throw toolError(
                    `unknown tool "${name}"; tools/list lists the built-ins (with a "project" argument) and each local project's namespaced workflow tools`,
                    'unknown-tool',
                );
            }
            target = owners[0];
        }
        if (target === undefined) throw toolError(`tool "${name}" is not routable`, 'not-routable');
        const route: GatewayMcpRoute = target;

        // G93 1704 R4: apply a project-limited caller's binding to the resolved target metadata
        // BEFORE any exposure check, warm or upstream start.
        if (!callerAllowedProject(meta, route.entry)) {
            throw toolError(
                `caller credential is not permitted to use project "${route.entry.name}"`,
                'project-forbidden',
                route.prefix,
                route.entry,
                403,
            );
        }

        // B94 1716 R2: root manifest calls enforce the exact effect/scope (and project binding)
        // before warming; a scoped bearer is forwarded upstream for revalidation.
        const routedTool = route.tools.find((tool) => tool.name === name);
        if (routedTool?.origin === 'manifest') {
            const decision = authorizeManifestTool({
                effect: routedTool.effect,
                principal: manifestPolicyPrincipal(meta?.principal),
                targetProject: route.entry.path,
            });
            if (!decision.allowed) {
                throw toolError(manifestDenialText(name, decision), 'forbidden_scope', route.prefix, route.entry, 403);
            }
        }

        // Task 1656 R1: a lazily started project is validated before any warm or forward.
        const exposure = await forwardingRefusal(route.entry, 'mcp');
        if (exposure !== null)
            throw toolError(
                await exposure.text().then((text) => text.trim()),
                'unsafe-exposure',
                route.prefix,
                route.entry,
            );

        // Task 1656 R2: a scoped caller's own bearer travels to the upstream for revalidation;
        // the legacy operator token rewrite applies only to the verified legacy operator and the
        // anonymous/loopback default. Untrusted actor metadata never authorizes anything.
        const scopedCaller =
            meta?.principal != null && meta.principal.anonymous !== true && meta.principal.legacyOperator !== true;
        const forwardedAuthorization =
            scopedCaller && typeof meta?.authorization === 'string' && meta.authorization.startsWith('Bearer ')
                ? meta.authorization
                : undefined;
        if (scopedCaller && forwardedAuthorization === undefined) {
            throw toolError(
                `cannot call project "${route.entry.name}" as caller "${meta?.principal?.callerId ?? ''}": the request carries no bearer to revalidate upstream`,
                'missing-caller-credential',
                route.prefix,
                route.entry,
            );
        }
        const token = deps.projectMcpToken?.();
        if (!scopedCaller && token === undefined) {
            throw toolError(
                `cannot call project "${route.entry.name}": the gateway has no project MCP token; set the variable named by server.auth.tokenEnv for this project`,
                'missing-token',
                route.prefix,
                route.entry,
            );
        }

        let port: number;
        try {
            port = await ensureUpstream(route.entry);
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw toolError(
                `could not start project "${route.entry.name}" for tool "${name}": ${message}`,
                'upstream-start-failed',
                route.prefix,
                route.entry,
            );
        }

        let response: Response;
        try {
            response = await dialUpstream(identityKey(route.entry), port, (authority) =>
                fetchUpstream(`http://${authority}/mcp`, {
                    method: 'POST',
                    redirect: 'manual',
                    headers: {
                        'content-type': 'application/json',
                        // 1446 R3: the upstream ledger records `via: gateway` and the actor.
                        'x-spur-mcp-via': 'gateway',
                        ...(!scopedCaller && meta?.actor != null && ACTOR_SHAPE.test(meta.actor)
                            ? { 'x-spur-actor': meta.actor }
                            : {}),
                        ...(deps.mcpProtocolVersion !== undefined
                            ? { 'mcp-protocol-version': deps.mcpProtocolVersion }
                            : {}),
                        ...(scopedCaller && forwardedAuthorization !== undefined
                            ? { authorization: forwardedAuthorization }
                            : token !== undefined && token !== ''
                              ? { authorization: `Bearer ${token}` }
                              : {}),
                    },
                    body: JSON.stringify({
                        jsonrpc: '2.0',
                        id: name,
                        method: 'tools/call',
                        params: { name, arguments: forwarded },
                    }),
                }),
            );
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw toolError(
                `project "${route.entry.name}" is unreachable for tool "${name}": ${message}`,
                'upstream-unreachable',
                route.prefix,
                route.entry,
            );
        }

        if (response.status === 401) {
            throw toolError(
                `project "${route.entry.name}" refused the gateway's MCP token (401); point the gateway at this project's token variable (server.auth.tokenEnv)`,
                'upstream-unauthorized',
                route.prefix,
                route.entry,
            );
        }
        const body = (await response.json().catch(() => null)) as {
            jsonrpc?: unknown;
            result?: unknown;
            error?: { message?: string } | null;
        } | null;
        const upstreamMessage = typeof body?.error?.message === 'string' ? body.error.message : undefined;
        // B94 1716: recognized upstream scope/project refusals stay HTTP 403 / FORBIDDEN; the
        // classification comes from the status, never from untrusted message text.
        if (response.status === 403) {
            const redact = (text: string): string => {
                let safe = text;
                for (const secret of [token, forwardedAuthorization?.slice('Bearer '.length)]) {
                    if (secret !== undefined && secret !== '') safe = safe.replaceAll(secret, '[redacted]');
                }
                return safe;
            };
            const detail = upstreamMessage === undefined ? 'forbidden' : redact(upstreamMessage);
            throw toolError(
                `project "${route.entry.name}" refused tool "${name}": ${detail}`,
                'upstream-refused',
                route.prefix,
                route.entry,
                403,
            );
        }
        const refusal = body?.jsonrpc === '2.0' ? body.error?.message : undefined;
        if (typeof refusal === 'string') {
            throw toolError(
                `project "${route.entry.name}" refused tool "${name}": ${
                    token !== undefined && token !== '' ? refusal.replaceAll(token, '[redacted]') : refusal
                }`,
                'upstream-refused',
                route.prefix,
                route.entry,
            );
        }
        if (!response.ok) {
            throw toolError(
                `project "${route.entry.name}" failed to answer tool "${name}" (${response.status}); check its serve log`,
                'upstream-error',
                route.prefix,
                route.entry,
            );
        }
        if (body === null || !Object.hasOwn(body, 'result')) {
            throw toolError(
                `project "${route.entry.name}" returned no result for tool "${name}"`,
                'upstream-no-result',
                route.prefix,
                route.entry,
            );
        }
        // The upstream result travels unchanged (R3): the gateway never reshapes a project's answer.
        return body.result;
    }

    const mcpRegistry = {
        async listTools(meta?: GatewayMcpRequestMeta): Promise<McpGatewayTool[]> {
            const routes = (await mcpRoutes(createNodeFileSystem())).filter((route) =>
                callerAllowedProject(meta, route.entry),
            );
            const collisions = collidingNamespaces(routes);
            const builtins = deps.builtinTools?.() ?? [];
            return [
                // Built-ins once, each extended with the required `project` selector (R1).
                ...builtins.map((tool) => {
                    const schema = (tool.inputSchema ?? {}) as {
                        properties?: Record<string, unknown>;
                        required?: string[];
                        [key: string]: unknown;
                    };
                    return {
                        ...tool,
                        inputSchema: {
                            ...schema,
                            type: 'object',
                            properties: {
                                project: {
                                    type: 'string',
                                    description:
                                        'Registered project name, gateway prefix, or absolute project path that should execute this tool',
                                },
                                ...(schema.properties ?? {}),
                            },
                            required: ['project', ...(schema.required ?? []).filter((name) => name !== 'project')],
                        },
                    };
                }),
                ...routes.flatMap((route) =>
                    route.namespace !== null && !collisions.has(route.namespace)
                        ? route.tools
                              .filter(
                                  (tool) =>
                                      tool.origin !== 'manifest' ||
                                      manifestDiscoveryAllowed(tool.effect, meta, route.entry.path),
                              )
                              .map(publicRouteTool)
                        : [],
                ),
            ];
        },

        /**
         * Every routed `tools/call` is counted once, refusals included (1446 R3): `calls` is the
         * attempt count, `failures` the ones that threw — before or after reaching a project.
         */
        async callTool(name: string, args: Record<string, unknown>, meta?: GatewayMcpRequestMeta): Promise<unknown> {
            const counted = toolCalls.get(name) ?? { calls: 0, failures: 0, lastCall: 0 };
            counted.calls += 1;
            counted.lastCall = Date.now();
            toolCalls.set(name, counted);
            const startedAt = performance.now();
            try {
                return await routeTool(name, args, meta);
            } catch (err) {
                counted.failures += 1;
                const refusal = err instanceof McpCallRefusal ? err : null;
                emit({
                    kind: 'mcp.call.failed',
                    name,
                    ...(refusal?.prefix !== undefined ? { prefix: refusal.prefix } : {}),
                    reason: refusal?.reason ?? 'tool-error',
                });
                if (
                    refusal?.entry !== undefined &&
                    refusal.reason !== 'project-forbidden' &&
                    !PROJECT_RECORDED_REASONS.has(refusal.reason)
                ) {
                    deps.onMcpCallFailed?.({
                        entry: refusal.entry,
                        tool: name,
                        argKeys: Object.keys(args).filter((key) => key !== 'project'),
                        reason: refusal.reason,
                        message: refusal.message,
                        durationMs: Math.round(performance.now() - startedAt),
                        actor: verifiedCallerId(meta),
                    });
                }
                throw err;
            }
        },

        async listResources(): Promise<unknown[]> {
            return [];
        },

        async readResource(uri: string): Promise<unknown> {
            throw toolError(
                `unknown resource "${uri}": the gateway exposes no resources (resources/list is empty)`,
                'unknown-resource',
            );
        },

        namespace(): string | null {
            return null;
        },

        async discoverExtras(entries?: ProjectEntry[]): Promise<{ projects: unknown[]; diagnostics: unknown[] }> {
            const registered = entries ?? (await deps.listProjects());
            const routes = await mcpRoutes(createNodeFileSystem(), registered);
            const collisions = collidingNamespaces(routes);
            const projects = routes.map((route) => ({
                name: route.entry.name,
                prefix: route.prefix,
                namespace: route.namespace,
            }));
            const diagnostics: Array<{ name: string; reason: string; remedy: string }> = [];
            for (const entry of registered) {
                if (!isLocalHost(entry.host)) {
                    diagnostics.push({
                        name: entry.name,
                        reason: 'remote-not-proxied (ADR-151)',
                        remedy: `run the project locally and spur projects add ${entry.path}`,
                    });
                }
            }
            for (const [namespace, names] of collisions) {
                diagnostics.push({
                    name: names.join(', '),
                    reason: 'namespace-collision',
                    remedy: `namespace "${namespace}" is claimed by ${names.join(' and ')}; unset a shared SPUR_MCP_NAMESPACE override and give each project a distinct plugins/<name>/plugin.json name`,
                });
            }
            return { projects, diagnostics };
        },
    } satisfies McpGatewayRegistry;

    /** Serve `/favicon.svg` and redirect `/favicon.ico` on GET/HEAD so browsers resolve the Spur icon cleanly. */
    function faviconResponse(method: string, pathname: string): Response {
        if (method !== 'GET' && method !== 'HEAD') {
            return new Response('Method Not Allowed\n', {
                status: 405,
                headers: { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' },
            });
        }
        if (pathname === '/favicon.ico') {
            return new Response(null, {
                status: 302,
                headers: { location: '/favicon.svg', 'cache-control': 'public, max-age=86400' },
            });
        }
        return new Response(method === 'HEAD' ? null : GATEWAY_FAVICON_SVG, {
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=86400' },
        });
    }

    const authEnv = deps.env ?? {};
    const localApiPolicy: LocalApiPolicy = deps.localApi ?? 'require';
    const gatewayBindHost = deps.bindHost ?? deps.edge?.bindHost ?? 'localhost';
    const gatewayListenerLoopback = isLoopbackBind(gatewayBindHost);
    const gatewayTokenEnv = deps.tokenEnv !== undefined ? deps.tokenEnv : (authEnv[SPUR_ENV_VARS.authTokenEnv] ?? null);
    const boardAuthHost = deps.boardAuthHost?.toLowerCase();
    if (boardAuthHost !== undefined) {
        if (!gatewayListenerLoopback) {
            throw new Error('server.gateway.boardAuthHost requires a loopback gateway bind address');
        }
        if (!deps.edge?.allowedHosts.some((host) => host.toLowerCase() === boardAuthHost)) {
            throw new Error('server.gateway.boardAuthHost must be listed in server.gateway.allowedHosts');
        }
        if (!gatewayTokenEnv || !authEnv[gatewayTokenEnv]) {
            throw new Error(
                'server.gateway.boardAuthHost requires the operator token configured by server.auth.tokenEnv',
            );
        }
    }

    function proxyBoardCredential(req: Request): string | undefined {
        if (boardAuthHost === undefined || gatewayTokenEnv === null || req.headers.has('authorization')) return;
        // A valid explicit session keeps its caller scope, project restrictions and revocation checks;
        // a stale or invalid one must not shadow the proxy credential on the Access-protected host.
        const session = readBoardSessionCookie(req.headers.get('cookie'));
        if (
            session !== undefined &&
            verifyBoardSession(session, { env: authEnv, tokenEnv: gatewayTokenEnv, local: false }) !== null
        )
            return;
        const hostname = hostHeaderHostname(req.headers.get('host') ?? undefined);
        if (
            hostname === undefined ||
            normalizeHostname(hostname) !== boardAuthHost ||
            normalizeHostname(new URL(req.url).hostname) !== boardAuthHost ||
            !isLoopbackRemoteAddress(deps.remoteAddress?.(req)) ||
            !isPublicHttpsRequest(req)
        )
            return;
        return `Bearer ${authEnv[gatewayTokenEnv]}`;
    }

    /** G93 1705: classify the original ingress before any header rewrite. */
    function ingressFacts(req: Request): { local: boolean; client: string } {
        const remote = deps.remoteAddress?.(req);
        const local = isGenuinelyLocalIngress({
            listenerLoopback: gatewayListenerLoopback,
            remoteAddress: remote,
            hostHeader: req.headers.get('host') ?? undefined,
            forwardingHeaders: hasForwardingHeaders((name) => req.headers.get(name) ?? undefined),
        });
        return { local, client: remote === undefined || remote === '' ? 'unknown' : remote };
    }

    function apiAuthOutcome(
        req: Request,
        pathname: string,
        targetProject: string | null,
        localApi: LocalApiPolicy,
        scope: CallerScope = 'api',
        session = true,
        proxyBoard = true,
    ) {
        const ingress = ingressFacts(req);
        const proxyCredential = proxyBoard && scope === 'api' ? proxyBoardCredential(req) : undefined;
        const outcome = authorizeApiRequest({
            authorization: proxyCredential ?? req.headers.get('authorization'),
            cookie: session ? req.headers.get('cookie') : null,
            local: ingress.local,
            // The `warn` fallback belongs to `/api/*` only.
            localApi: scope === 'api' ? localApi : 'require',
            scope,
            tokenEnv: gatewayTokenEnv,
            env: authEnv,
            targetProject,
            projectGet: targetProject && req.method === 'GET' ? pathname + new URL(req.url).search : undefined,
            client: ingress.client,
            route: `${req.method.toUpperCase()} ${new URL(req.url).pathname}`,
        });
        return { outcome, local: ingress.local, client: ingress.client, proxyCredential };
    }

    function apiDenial(outcome: ReturnType<typeof authorizeApiRequest>, scope: CallerScope = 'api'): Response {
        const status = outcome.status ?? 401;
        const code = status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN';
        const message =
            outcome.reason === 'project-forbidden'
                ? 'caller credential is not permitted for the requested project'
                : outcome.reason === 'insufficient-scope'
                  ? `caller credential lacks the ${scope} scope`
                  : `a bearer credential with the ${scope} scope is required`;
        return Response.json(
            { error: { code, message } },
            { status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer realm="spur-api"' } : undefined },
        );
    }

    function recordApiDeprecation(outcome: ReturnType<typeof authorizeApiRequest>, pathname: string): void {
        recordDeprecatedLocalApiAccess(outcome.deprecation, () => {
            emit({ kind: 'guard.deprecated', path: pathname, reason: 'unauthenticated-local-api' });
        });
    }

    /** True when the public request arrived over an HTTPS origin/tunnel scheme. */
    function requestUsesHttps(req: Request): boolean {
        if (isPublicHttpsRequest(req)) return true;
        const origin = req.headers.get('origin');
        if (origin === null) return false;
        try {
            return new URL(origin).protocol === 'https:';
        } catch {
            return false;
        }
    }

    function isApiPath(pathname: string): boolean {
        return pathname === '/api' || pathname.startsWith('/api/');
    }

    /** Count every final response once, so refusals and upstream failures are not invisible (R1). */
    const handle = async (req: Request): Promise<Response> => {
        const url = new URL(req.url);
        if (deps.edge) {
            const refused = gatewayGuard(req, deps.edge);
            if (refused) {
                emit({
                    kind: refused.status === 421 ? 'guard.host' : 'guard.csrf',
                    path: url.pathname,
                    status: refused.status,
                });
                return refused;
            }
        }
        if (proxyBoardCredential(req) !== undefined && isCrossSiteCookieWrite(req)) {
            return forbiddenOrigin();
        }
        if (url.pathname === '/' || url.pathname === '') {
            return index();
        }
        if (url.pathname === '/favicon.svg' || url.pathname === '/favicon.ico') {
            return faviconResponse(req.method, url.pathname);
        }
        // Before prefix matching: `/mcp` is the gateway's own MCP entry, never a project prefix.
        if (url.pathname === '/mcp') {
            if (deps.mcp === undefined) {
                return new Response('Not Found\n', { status: 404, headers: { 'content-type': 'text/plain' } });
            }
            let dispatched = false;
            const response = await deps.mcp(req, {
                ...mcpRegistry,
                callTool: (name, args, meta) => {
                    dispatched = true;
                    return mcpRegistry.callTool(name, args, meta);
                },
            });
            // Refused before any tool ran (auth, protocol revision, unknown method): no ledger row exists.
            if (req.method === 'POST' && response.status >= 400 && !dispatched) {
                emit({
                    kind: 'mcp.request.rejected',
                    status: response.status,
                    reason: response.headers.get('x-spur-mcp-error') ?? `http_${response.status}`,
                });
            }
            return response;
        }
        const rootApiPath = isApiPath(url.pathname);
        const isPublicHealth = url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD');
        const method = req.method.toUpperCase();
        if (url.pathname === '/api/session' && (method === 'POST' || method === 'DELETE')) {
            const ingress = ingressFacts(req);
            const input = {
                request: req,
                env: authEnv,
                tokenEnv: gatewayTokenEnv,
                local: ingress.local,
                targetProject: null,
                clientIdentity: ingress.client,
                publicHttps: requestUsesHttps(req),
            };
            return method === 'POST' ? handleBoardSessionPost(input) : handleBoardSessionDelete(input);
        }
        let rootPrincipal: CallerPrincipal | null = null;
        let rootAuthOutcome: ReturnType<typeof authorizeApiRequest> | null = null;
        if (isPublicHealth) {
            // Reserve exactly the bare liveness view on public health; a credentialed caller
            // (operator or an api-scoped caller token) may receive operational detail.
            const { outcome } = apiAuthOutcome(req, url.pathname, null, 'require');
            const detail = isCredentialedOutcome(outcome);
            const listed = detail ? await localEntries() : [];
            const allowed = outcome.principal?.projects;
            const knownForHealth =
                allowed === undefined
                    ? listed
                    : listed.filter(({ entry }) =>
                          allowed.some(
                              (candidate) => normalizeProjectPath(candidate) === normalizeProjectPath(entry.path),
                          ),
                      );
            return health(knownForHealth, url.searchParams.get('mcpSince'), detail);
        }
        if (rootApiPath) {
            const { outcome } = apiAuthOutcome(req, url.pathname, null, localApiPolicy);
            rootAuthOutcome = outcome;
            if (!outcome.allowed) return apiDenial(outcome);
            rootPrincipal = outcome.principal;
            recordApiDeprecation(outcome, url.pathname);
        }
        if (
            deps.peers !== undefined &&
            (url.pathname === '/api/peers' ||
                url.pathname === '/api/peers/invite' ||
                url.pathname === '/api/peers/unpair')
        ) {
            return deps.peers(req);
        }
        if (url.pathname === '/api/projects/remove') {
            return removeProject(req, rootPrincipal);
        }
        if (
            url.pathname === '/api/projects/start' ||
            url.pathname === '/api/projects/stop' ||
            url.pathname === '/api/projects/restart'
        ) {
            return projectLifecycle(
                req,
                url.pathname.slice('/api/projects/'.length) as 'start' | 'stop' | 'restart',
                rootPrincipal,
            );
        }
        const registered = await deps.listProjects();
        const known = await localEntries(registered);
        if (url.pathname === '/api/health') {
            // Non-GET/HEAD health reaches here only after root API authorization.
            return health(known, url.searchParams.get('mcpSince'), rootAuthOutcome !== null);
        }

        const segments = url.pathname.split('/');
        const requested = `/${segments[1] ?? ''}`;
        const match = known.find(({ prefix }) => prefix === requested);
        if (!match) {
            const importedRows = (await importedProjectRows(registered)).filter((row) => row.prefix === requested);
            if (importedRows.length > 0) {
                const unavailable = importedRows.filter((row) => !row.available || importedRows.length > 1);
                if (unavailable.length > 0) return importedUnavailableResponse(unavailable);
                const row = importedRows[0];
                if (row === undefined) {
                    // Unreachable after the length check; kept for the type narrowing.
                } else if (url.pathname === row.prefix) {
                    return new Response(null, {
                        status: 308,
                        headers: { location: `${row.prefix}/${url.search}` },
                    });
                } else {
                    const importedRest = url.pathname.slice(row.prefix.length);
                    return handleImportedRequest(req, row, importedRest, url.search, method, url.pathname);
                }
            }
            const importedPrefixes = (await importedProjectRows(registered)).map((row) => row.prefix);
            const prefixes =
                [...known.map(({ prefix }) => prefix), ...importedPrefixes].join(', ') || '(none registered)';
            return new Response(`Unknown prefix ${requested}. Known prefixes: ${prefixes}\n`, {
                status: 404,
                headers: { 'content-type': 'text/plain; charset=utf-8' },
            });
        }

        const collisions = findPrefixCollisions(registered);
        const collidingNames = collisions.get(match.prefix);
        if (collidingNames) {
            emit({ kind: 'route.collision', prefix: match.prefix, names: collidingNames });
            return new Response(
                `Prefix ${match.prefix} is claimed by "${collidingNames.join('" and "')}"; ` +
                    `set one with spur projects add <path> --prefix /<other>\n`,
                { status: 409, headers: { 'content-type': 'text/plain; charset=utf-8' } },
            );
        }

        if (url.pathname === match.prefix) {
            return new Response(null, { status: 308, headers: { location: `${match.prefix}/${url.search}` } });
        }

        const rest = url.pathname.slice(match.prefix.length);
        // G93 1705 R4: authorize prefixed `/api/*` at the gateway BEFORE resolving/starting upstream
        // work. A strictly local call keeps the clean loopback hop (no synthetic forwarding
        // headers); external authenticated traffic keeps its provenance for project revalidation.
        const prefixedApi = rest === '/api' || rest.startsWith('/api/');
        const sessionRoute = rest === '/api/session' && (method === 'POST' || method === 'DELETE');
        let cleanLocalHop = false;
        let proxyCredential: string | undefined;
        let sessionSignIn = false;
        let sessionClient: string | null = null;
        if (prefixedApi) {
            if (sessionRoute) {
                if (isCrossSiteCookieWrite(req)) {
                    return Response.json(
                        { error: { code: 'FORBIDDEN', message: 'cross-origin request refused' } },
                        { status: 403 },
                    );
                }
                const ingress = ingressFacts(req);
                cleanLocalHop = ingress.local;
                if (method === 'POST') {
                    sessionSignIn = true;
                    sessionClient = ingress.client;
                    if (isSessionSignInBlocked(sessionClient)) {
                        return Response.json(
                            { error: { code: 'RATE_LIMITED', message: 'sign-in temporarily unavailable' } },
                            { status: 429 },
                        );
                    }
                }
            } else {
                const {
                    outcome,
                    local,
                    proxyCredential: credential,
                } = apiAuthOutcome(req, rest, match.entry.path, localApiPolicy);
                if (!outcome.allowed) return apiDenial(outcome);
                recordApiDeprecation(outcome, url.pathname);
                cleanLocalHop = local;
                proxyCredential = credential;
            }
        }
        // Task 1656 R1: protocol routes are validated against the effective target project config
        // before ensureUpstream warms anything or the request is forwarded.
        const surface = forwardedSurface(rest, req.method);
        if (surface === 'mcp') {
            // B94 1716 R2: a verified caller's project binding is enforced before warming the
            // prefixed proxy; the upstream dispatcher remains definitive for exact tool scope.
            const token = extractBearerToken(req.headers.get('authorization'));
            const registryOverride = authEnv.SPUR_CALLERS_FILE?.trim();
            const caller =
                token === undefined
                    ? null
                    : resolveCallerToken(token, registryOverride ? { registryPath: registryOverride } : {});
            if (caller !== null && !principalAllowsProject(caller, match.entry.path)) {
                emit({
                    kind: 'mcp.request.rejected',
                    status: 403,
                    prefix: match.prefix,
                    reason: 'forbidden_scope',
                });
                return Response.json(
                    {
                        error: {
                            code: 'FORBIDDEN',
                            message: 'caller credential is not permitted for the requested project',
                        },
                    },
                    { status: 403, headers: { 'X-Spur-Mcp-Error': 'forbidden' } },
                );
            }
        }
        if (surface !== null) {
            const refusal = await forwardingRefusal(match.entry, surface);
            if (refusal !== null) return refusal;
        }

        const proxyOptions: { omitSyntheticForwarding?: boolean; forwardedProto?: string; replaceCredential?: string } =
            {};
        if (cleanLocalHop) proxyOptions.omitSyntheticForwarding = true;
        if (sessionRoute && requestUsesHttps(req)) proxyOptions.forwardedProto = 'https';
        if (proxyCredential !== undefined) proxyOptions.replaceCredential = proxyCredential;
        const response = await proxy(
            req,
            match.entry,
            match.prefix,
            rest,
            url.search,
            Object.keys(proxyOptions).length > 0 ? proxyOptions : undefined,
        );
        if (sessionSignIn && sessionClient !== null) {
            if (response.status >= 200 && response.status < 300) recordSessionSignInSuccess(sessionClient);
            else if (response.status === 401) recordSessionSignInFailure(sessionClient);
        }
        if (proxyCredential !== undefined) {
            response.headers.set('x-spur-board-auth', 'proxy');
            response.headers.set('cache-control', 'private, no-store');
        }
        return response;
    };

    // Not named `fetch`: a const of that name would shadow the global that line `fetchUpstream` falls back to.
    const fetchHandler = async (req: Request): Promise<Response> => {
        const response = await handle(req);
        if (isApiPath(new URL(req.url).pathname) && proxyBoardCredential(req) !== undefined) {
            response.headers.set('cache-control', 'private, no-store');
        }
        if (deps.mcp !== undefined && req.method === 'POST' && new URL(req.url).pathname === '/mcp') {
            countMcp(response.status);
        }
        counters.requests += 1;
        if (response.status >= 500) counters.status5xx += 1;
        else if (response.status >= 400) counters.status4xx += 1;
        return response;
    };

    /** Local credential the peer-served hop presents upstream; peer tokens never reach a project server. */
    function peerUpstreamCredential(): { authorization: string | null; machineLocal: boolean } {
        if (gatewayTokenEnv !== null && gatewayTokenEnv !== '') {
            const operator = authEnv[gatewayTokenEnv];
            if (operator !== undefined && operator !== '')
                return { authorization: `Bearer ${operator}`, machineLocal: false };
        }
        const local = readLocalToken(authEnv);
        return { authorization: local === null ? null : `Bearer ${local}`, machineLocal: true };
    }

    /** G93 1709: serve one peer-credentialed request to a local (one-hop) project route. */
    async function servePeerProject(req: Request, principal: CallerPrincipal): Promise<Response> {
        const url = new URL(req.url);
        const segments = url.pathname.split('/');
        const requested = `/${segments[1] ?? ''}`;
        const entries = await deps.listProjects();
        const match = (await localEntries(entries)).find(({ prefix }) => prefix === requested);
        if (!match) {
            return new Response(`Unknown prefix ${requested} on the peer listener\n`, {
                status: 404,
                headers: { 'content-type': 'text/plain; charset=utf-8' },
            });
        }
        const rest = url.pathname.slice(match.prefix.length);
        const route = decodePeerRoute(rest);
        if (route === null) return malformedPath();
        if (route === '/api/session' || route.startsWith('/api/session/')) {
            return Response.json(
                { error: { code: 'FORBIDDEN', message: 'sign-in is not available on the peer listener' } },
                { status: 403 },
            );
        }
        // The peer gateway may be forwarding a caller that holds less than the pair does.
        const delegate = narrowToDelegatedScopes(principal, (name) => req.headers.get(name));
        const required = peerRouteScope(route);
        if (!hasCallerScope(delegate, required)) {
            return Response.json(
                { error: { code: 'FORBIDDEN', message: `peer credential lacks the required scope: ${required}` } },
                { status: 403 },
            );
        }
        if (url.pathname === match.prefix) {
            return new Response(null, { status: 308, headers: { location: `${match.prefix}/${url.search}` } });
        }
        const surface = forwardedSurface(route, req.method);
        if (surface !== null) {
            const refusal = await forwardingRefusal(match.entry, surface);
            if (refusal !== null) return refusal;
        }
        const credential = peerUpstreamCredential();
        // The machine-local token is refused beside forwarding headers. The public Agent Card needs no
        // credential but does need them to advertise its URL.
        return proxy(req, match.entry, match.prefix, rest, url.search, {
            replaceCredential: credential.authorization,
            delegate,
            ...(credential.machineLocal && !isAgentCardPath(route) ? { omitSyntheticForwarding: true } : {}),
        });
    }

    return { fetch: fetchHandler, warmScheduledProjects, servePeerProject };
}

/**
 * The pure request handler: no startup side effect. `startGateway` builds the runtime and is the
 * only caller that fires the warm (task 1615).
 */
export function createGatewayHandler(deps: GatewayDeps): (req: Request) => Promise<Response> {
    return createGatewayRuntime(deps).fetch;
}
