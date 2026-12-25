import {
    assertSafeListenerExposure,
    type CallerPrincipal,
    createGatewayRuntime,
    createPeerService,
    createPeerSyncService,
    type GatewayDeps,
    isLoopbackBind,
    type McpGatewayRegistry,
    normalizeProjectPath,
    type PeerInventory,
    type PeerInventoryMember,
    type PeerService,
    resolveCallerToken,
} from '@gobing-ai/spur-app';
import { getEnvVars, SPUR_ENV_VARS, type SpurConfig } from '@gobing-ai/spur-config';
import { isLocalHost, resolveProjectPrefix } from '@gobing-ai/spur-config/loader';
import { bearerGuard, bootstrapMachineLocalToken, hasExplicitHome } from './middleware/bearer-guard';
import { TOOL_DESCRIPTORS } from './modules/mcp';
import {
    handleMcpHttpRequest,
    type McpHandlerRegistry,
    McpProtocolError,
    MIN_MCP_PROTOCOL_VERSION,
} from './modules/mcp/protocol';
import { createPeerListenerManager, type PeerListenerManager } from './peer-listener';

/** A running gateway listener. */
export interface GatewayHandle {
    /** Bound port (the requested one unless the caller asked for an ephemeral port). */
    port: number;
    /** Base URL the gateway answers on. */
    url: string;
    /** Stop accepting connections and drop in-flight ones. */
    stop(): void;
    /** G93 1709: refresh every due paired peer's inventory now (also runs on the gateway timer). */
    refreshPeers(): Promise<void>;
}

/** Options for {@link startGateway}. */
export interface StartGatewayOptions {
    /** Fixed public port (default comes from `server.gateway.port`). */
    port: number;
    /** Bind address (default `localhost`). */
    host: string;
    /** Routing/upstream seams; the CLI composes registry + start path. */
    deps: GatewayDeps;
    /**
     * Gateway-hosted MCP (task 1382), driven by `server.mcp` (K44 1450): one switch and the unified
     * operator token (`server.auth.tokenEnv`) authenticate callers here and are forwarded to each
     * project's loopback `/mcp`. G94 retired the per-surface token and unauthenticated switch.
     * The handler is composed here so `packages/app` never imports this transport.
     */
    mcp?: {
        enabled: boolean;
        /** NAME of the unified operator token variable (`server.auth.tokenEnv`); never the value. */
        tokenEnv?: string | null;
        env?: Record<string, string | undefined>;
    };
    /** Environment for `/api/*` auth resolution (tokens, caller registry, local token). */
    env?: Record<string, string | undefined>;
    /** `server.auth.localApi` policy for uncredentialed local `/api/*` calls (default `require`). */
    localApi?: 'warn' | 'require';
    /** Warning sink for startup deprecations (defaults to a process warning); never receives a token. */
    onWarn?: (message: string, detail?: Record<string, unknown>) => void;
    /** `server.gateway.peerPort`; defaults to the gateway port (design §3.2). */
    peerPort?: number;
    /** Test seam for the peer listener bind addresses; omitted uses non-loopback IPv4 interfaces. */
    peerHosts?: readonly string[];
    /** G93 1709: peer inventory sync clock/interval seams (tests inject a clock and disable the timer). */
    peerSync?: { now?: () => number; intervalMs?: number; enabled?: boolean };
}

/** Peer addresses captured by the Bun listener so the root MCP guard can classify local calls. */
const requestRemoteAddresses = new WeakMap<Request, string>();

/** Resolve the unified operator token variable NAME from the explicit option or the env mirror. */
function unifiedTokenEnvFor(mcp: StartGatewayOptions['mcp'], env: Record<string, string | undefined>): string | null {
    if (mcp?.tokenEnv !== undefined) return mcp.tokenEnv === null || mcp.tokenEnv === '' ? null : mcp.tokenEnv;
    const fromEnv = env[SPUR_ENV_VARS.authTokenEnv]?.trim();
    return fromEnv !== undefined && fromEnv !== '' ? fromEnv : null;
}

/**
 * Start the one-port project gateway (feature K4, ADR-151 §4).
 *
 * Deliberately not `startServer`: the gateway owns no database, fleet, scheduler or job worker, so
 * its lifetime is independent of any project's serve. Binding failures surface as one actionable
 * message because `spur self status` and the daemon plist both read it.
 */
export function startGateway(options: StartGatewayOptions): GatewayHandle {
    const warn =
        options.onWarn ??
        ((message: string, detail?: Record<string, unknown>) => {
            process.emitWarning(detail === undefined ? message : `${message} ${JSON.stringify(detail)}`);
        });
    const mcpEnv = options.mcp?.env ?? (options.mcp === undefined ? {} : getEnvVars());
    const gatewayEnv = options.env ?? mcpEnv;
    const unifiedTokenEnv = unifiedTokenEnvFor(options.mcp, gatewayEnv);
    if (options.mcp !== undefined && hasExplicitHome(mcpEnv)) {
        bootstrapMachineLocalToken(mcpEnv, warn);
    }
    // Task 1656 R1: the gateway's own MCP surface must not be externally reachable with an unset
    // token (K44 1450: one server.mcp switch for project + gateway). Task 1704: the unified
    // operator token satisfies the exposure policy; G94 retired the unauthenticated fallback.
    assertSafeListenerExposure({
        host: options.host,
        surfaces: [
            {
                surface: 'mcp',
                enabled: options.mcp?.enabled === true,
            },
        ],
        env: mcpEnv,
        ...(unifiedTokenEnv === null ? {} : { authTokenEnv: unifiedTokenEnv }),
    });
    const peerServiceHolder: { current?: PeerService } = {};
    let peerManager: PeerListenerManager | undefined;

    function syncPeerListener(): void {
        peerManager?.sync();
    }

    function peerInventory(): Promise<PeerInventory> {
        return buildPeerInventory(options.deps);
    }

    const gatewayDeps: GatewayDeps = {
        ...options.deps,
        env: gatewayEnv,
        tokenEnv: unifiedTokenEnv,
        localApi: options.localApi ?? 'require',
        bindHost: options.host,
        remoteAddress: options.deps.remoteAddress ?? ((req) => requestRemoteAddresses.get(req)),
    };
    gatewayDeps.peers = (req) => {
        const service = peerServiceHolder.current;
        if (service === undefined) {
            return Promise.resolve(new Response('Peer routes unavailable\n', { status: 503 }));
        }
        return service.handleLocalRequest(req);
    };
    const runtime = createGatewayRuntime(withGatewayMcp(gatewayDeps, options.mcp, options.host));
    const peerService = createPeerService({
        env: gatewayEnv,
        gatewayPort: options.port,
        ...(options.peerPort === undefined ? {} : { peerPort: options.peerPort }),
        inventory: peerInventory,
        onListenerChange: () => syncPeerListener(),
        ownsProjectPath: async (pathname) => {
            const requested = `/${pathname.split('/')[1] ?? ''}`;
            const entries = await options.deps.listProjects();
            return entries.some((entry) => isLocalHost(entry.host) && resolveProjectPrefix(entry) === requested);
        },
        proxyProject: (req, principal) => runtime.servePeerProject(req, principal),
    });
    peerServiceHolder.current = peerService;
    peerManager = createPeerListenerManager({
        service: peerService,
        ...(options.peerHosts === undefined ? {} : { hosts: () => options.peerHosts ?? [] }),
    });
    const peerSync = createPeerSyncService({
        env: gatewayEnv,
        ...(options.peerSync?.now === undefined ? {} : { now: options.peerSync.now }),
    });
    let server: ReturnType<typeof Bun.serve>;
    try {
        server = Bun.serve({
            port: options.port,
            hostname: options.host,
            // Idle SSE streams must not be cut by the runtime's default idle timeout.
            idleTimeout: 0,
            fetch: (req, serverForRequest) => {
                const info = typeof serverForRequest?.requestIP === 'function' ? serverForRequest.requestIP(req) : null;
                if (info !== null && info !== undefined && typeof info.address === 'string' && info.address !== '') {
                    requestRemoteAddresses.set(req, info.address);
                }
                return runtime.fetch(req);
            },
        });
    } catch (err) {
        const code = (err as { code?: unknown })?.code;
        if (code === 'EADDRINUSE') {
            throw new Error(`Gateway port ${options.port} is already in use by another process`);
        }
        throw err;
    }
    const port = server.port ?? options.port;
    // 1707 R5: open the peer listener at boot only while an invite or peer already needs it.
    try {
        peerManager.sync();
    } catch {
        // A peer store failure is retried by the sync tick; never blocks the gateway listener.
    }
    // 1615: after the bind only, so a port clash never starts a project serve. Fire-and-forget: the
    // listener answers while the scheduled projects' serves come up, each failure isolated.
    void runtime.warmScheduledProjects();
    let peerSyncTimer: ReturnType<typeof setInterval> | undefined;
    if (options.peerSync?.enabled !== false) {
        peerSyncTimer = setInterval(() => {
            void peerSync.refreshDue().catch(() => {});
        }, options.peerSync?.intervalMs ?? 5_000);
        (peerSyncTimer as { unref?: () => void }).unref?.();
        void peerSync.refreshDue().catch(() => {});
    }
    return {
        port,
        url: `http://${options.host}:${port}`,
        stop: () => {
            if (peerSyncTimer !== undefined) clearInterval(peerSyncTimer);
            peerManager?.stop();
            server.stop(true);
        },
        refreshPeers: () => peerSync.refreshDue(),
    };
}

/** The read-only peer inventory: local projects and declared fleet members, never paths or config. */
async function buildPeerInventory(deps: GatewayDeps): Promise<PeerInventory> {
    const entries = await deps.listProjects();
    const local = entries.filter((entry) => isLocalHost(entry.host));
    const projects = local.map((entry) => ({
        name: entry.name,
        prefix: resolveProjectPrefix(entry) ?? '',
        state: entry.port > 0 ? 'running' : 'stopped',
    }));
    const members: PeerInventoryMember[] = [];
    for (const entry of local) {
        if (deps.loadProjectConfig === undefined) continue;
        const projectPrefix = resolveProjectPrefix(entry) ?? '';
        let config: SpurConfig | null = null;
        try {
            config = await deps.loadProjectConfig(entry.path);
        } catch {
            config = null;
        }
        const fleetMembers = config?.agent?.fleet?.members ?? [];
        fleetMembers.forEach((member, index) => {
            const id = member.id ?? `${member.role ?? member.executor ?? 'member'}-${String(index + 1)}`;
            const agent = member.executor ?? member.role ?? (member.a2a !== undefined ? 'a2a' : 'unknown');
            members.push({
                id: `${entry.name}-${id}`,
                agent,
                capabilities: [...(member.accepts ?? [])],
                state: member.enabled === false ? 'disabled' : 'declared',
                project: projectPrefix,
            });
        });
    }
    return { projects, members };
}

interface GatewayExtras {
    projects: unknown[];
    diagnostics: unknown[];
}

function objectName(item: unknown): string | undefined {
    if (item === null || typeof item !== 'object') return undefined;
    const name = (item as { name?: unknown }).name;
    return typeof name === 'string' ? name : undefined;
}

/**
 * Filter root-MCP discovery metadata for a project-limited caller before it sees the list
 * (G93 1704 R4): allowed projects keep their entries; diagnostics naming a disallowed project
 * are withheld; an unreadable registry fails closed with an empty list.
 */
async function filterExtrasForPrincipal(
    extras: GatewayExtras,
    projects: readonly string[] | undefined,
    deps: GatewayDeps,
): Promise<GatewayExtras> {
    if (projects === undefined) return extras;
    const allowedPaths = new Set(projects.map((entry) => normalizeProjectPath(entry)));
    let entries: Awaited<ReturnType<GatewayDeps['listProjects']>>;
    try {
        entries = await deps.listProjects();
    } catch {
        return { projects: [], diagnostics: [] };
    }
    const allowedNames = new Set(
        entries.filter((entry) => allowedPaths.has(normalizeProjectPath(entry.path))).map((entry) => entry.name),
    );
    const disallowedNames = [
        ...new Set(
            entries.filter((entry) => !allowedPaths.has(normalizeProjectPath(entry.path))).map((entry) => entry.name),
        ),
    ];
    return {
        projects: extras.projects.filter((item) => {
            const name = objectName(item);
            return name !== undefined && allowedNames.has(name);
        }),
        diagnostics: extras.diagnostics.filter((item) => {
            const name = objectName(item);
            return name !== undefined && !disallowedNames.some((bad) => name.includes(bad));
        }),
    };
}

/**
 * Compose the root `/mcp` handler onto the gateway deps (task 1382 R2/R3).
 *
 * Disabled means no handler at all, so `/mcp` stays a 404 rather than a proxy attempt at a project
 * prefix. Enabled means the SAME bearer guard and token variable the project surfaces use (K44
 * 1450: one `server.mcp` credential), under its own realm, plus a registry whose only job is discover (1383 fills tools and calls).
 * G93 1704 adds the unified operator token, project binding filtering/403 routing and the
 * machine-local token on genuinely loopback requests.
 */
function withGatewayMcp(deps: GatewayDeps, mcp: StartGatewayOptions['mcp'], host: string): GatewayDeps {
    if (mcp?.enabled !== true) return deps;
    const env = mcp.env ?? getEnvVars();
    const unifiedTokenEnv = unifiedTokenEnvFor(mcp, env);
    const unifiedTokenValue = unifiedTokenEnv === null ? undefined : env[unifiedTokenEnv];
    const guard = bearerGuard({
        realm: 'spur-gateway-mcp',
        surface: 'gateway-mcp',
        tokenEnv: unifiedTokenEnv,
        env,
        listenerLoopback: isLoopbackBind(host),
        resolveCaller: (token) => resolveCallerToken(token),
        unauthenticated: () => ({ error: { code: 'UNAUTHENTICATED', message: 'a bearer token is required' } }),
        unconfigured: () => ({
            error: {
                code: 'INTERNAL_ERROR',
                message:
                    'the gateway mcp endpoint has no token configured; set the variable named by server.auth.tokenEnv',
            },
        }),
    });
    return {
        ...deps,
        mcpAuth: {
            envName: unifiedTokenEnv ?? '',
            // 1449 R3: presence and policy are separate signals — an unauthenticated gateway has no token.
            tokenPresent: Boolean(unifiedTokenValue !== undefined && unifiedTokenValue !== ''),
        },
        // Task 1383 R1/R3: the five `sp_*` descriptors and the upstream protocol version.
        builtinTools: () => TOOL_DESCRIPTORS,
        projectMcpNamespace: env[SPUR_ENV_VARS.mcpNamespace],
        projectMcpToken: () => {
            if (unifiedTokenValue !== undefined && unifiedTokenValue !== '') return unifiedTokenValue;
            return undefined;
        },
        mcpProtocolVersion: MIN_MCP_PROTOCOL_VERSION,
        mcp: async (req: Request, registry: McpGatewayRegistry): Promise<Response> => {
            // The guard speaks the Hono-shaped context the project mounts use; adapt the raw request.
            const auth = guard.authenticate({
                req: {
                    header: (name: string) => req.headers.get(name) ?? undefined,
                    path: new URL(req.url).pathname,
                    raw: req,
                },
                ...(requestRemoteAddresses.has(req) ? { remoteAddress: requestRemoteAddresses.get(req) } : {}),
            });
            if (auth.denied !== null) return auth.denied;
            // 1656 R2: the verified principal plus (for a scoped caller) the caller's own bearer
            // travel into the registry so the project revalidates them; nothing trusts a header.
            const scoped =
                auth.principal !== null && auth.principal.anonymous !== true && auth.principal.legacyOperator !== true;
            const registryForRequest = registryWithJsonErrors(registry, auth.principal, deps);
            // The app layer owns routing; the server adapter owns the wire protocol (1383 R3).
            return handleMcpHttpRequest(req, registryForRequest, {
                principal: auth.principal,
                authorization: scoped ? (req.headers.get('authorization') ?? null) : null,
            });
        },
    };
}

/**
 * Translate a gateway routing 403 into the MCP protocol's FORBIDDEN envelope and filter discovery
 * metadata by the verified caller's project limit (G93 1704 R4).
 */
function registryWithJsonErrors(
    registry: McpGatewayRegistry,
    principal: CallerPrincipal | null,
    deps: GatewayDeps,
): McpHandlerRegistry {
    const base = registry as unknown as McpHandlerRegistry;
    return {
        ...base,
        listTools: (meta) => registry.listTools(meta),
        callTool: async (name, args, meta) => {
            try {
                return await registry.callTool(name, args, meta);
            } catch (error) {
                if (error instanceof Error && (error as { status?: unknown }).status === 403) {
                    throw new McpProtocolError(403, 'FORBIDDEN', -32000, error.message);
                }
                throw error;
            }
        },
        discoverExtras: async () =>
            filterExtrasForPrincipal(await registry.discoverExtras(), principal?.projects, deps),
    };
}
