import {
    authorizeApiRequest,
    type CallerPrincipal,
    hasForwardingHeaders,
    isGenuinelyLocalIngress,
    isLoopbackBind,
    normalizeProjectPath,
    recordDeprecatedLocalApiAccess,
    remoteAddressFromRequest,
} from '@gobing-ai/spur-app';
import { buildConfigFromEnv, getEnvVars, type SpurConfig } from '@gobing-ai/spur-config';
import type { Context, MiddlewareHandler } from 'hono';
import { version } from '../../package.json';
import type { ServerContext } from '../context';
import { bearerEnv } from './bearer-guard';

declare module 'hono' {
    interface ContextVariableMap {
        taskReader: boolean;
        summaryReader: boolean;
        apiPrincipal: CallerPrincipal | null;
        apiAuthRevalidate: (() => boolean) | undefined;
    }
}

/** The effective `/api/*` auth policy for one project listener. */
export interface ApiAuthSettings {
    tokenEnv: string | null;
    listenerLoopback: boolean;
    localApi: 'warn' | 'require';
}

/** Resolve auth policy from the bound listener host and merged config; failures fail closed. */
export function apiAuthSettings(
    ctx: Pick<ServerContext, 'spurConfig' | 'listenerHost'> | object | undefined,
    env: Record<string, string | undefined>,
): ApiAuthSettings {
    const source = (ctx ?? {}) as { spurConfig?: Pick<SpurConfig, 'server'> | null; listenerHost?: string };
    try {
        const config = buildConfigFromEnv(env, source.spurConfig ?? null);
        return {
            tokenEnv: config.server.auth?.tokenEnv ?? null,
            listenerLoopback: isListenerLoopback(source.listenerHost ?? config.server.host),
            localApi: config.server.auth?.localApi ?? 'require',
        };
    } catch {
        return { tokenEnv: null, listenerLoopback: false, localApi: 'require' };
    }
}

function isListenerLoopback(host: string): boolean {
    return isLoopbackBind(host);
}

/**
 * Public routes under `/api/*` (G93 1705 R1): bare liveness is public; the Board sign-in exchange
 * (`POST /api/session`) is owned by task 1706 with its own auth/rate/CSRF controls.
 */
function isPublicApiRoute(method: string, path: string): boolean {
    if (path === '/api/health' && (method === 'GET' || method === 'HEAD')) return true;
    if (path === '/api/session' && (method === 'POST' || method === 'DELETE')) return true;
    return false;
}

function denialResponse(status: 401 | 403, reason: string): Response {
    const code = status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN';
    const message =
        reason === 'project-forbidden'
            ? 'caller credential is not permitted for the requested project'
            : reason === 'insufficient-scope'
              ? 'caller credential lacks the api scope'
              : reason === 'local-require'
                ? 'unauthenticated local API access is refused; send a bearer credential with the api scope'
                : 'a bearer credential with the api scope is required';
    return Response.json(
        { error: { code, message } },
        {
            status,
            headers: status === 401 ? { 'WWW-Authenticate': 'Bearer realm="spur-api"' } : undefined,
        },
    );
}

function emitDeprecation(ctx: ServerContext | undefined, message: string, detail: Record<string, unknown>): void {
    if (ctx?.logger !== undefined) {
        ctx.logger.warn(message, detail);
        return;
    }
    const processGlobal = (globalThis as typeof globalThis & { process?: { emitWarning?: (text: string) => void } })
        .process;
    processGlobal?.emitWarning?.(`${message} ${JSON.stringify(detail)}`);
}

/** Build the Hono `/api/*` authorization middleware for one project server. */
export function apiAuthMiddleware(ctx?: ServerContext): MiddlewareHandler {
    return async (c, next) => {
        const method = c.req.method.toUpperCase();
        const path = c.req.path;
        if (isPublicApiRoute(method, path)) return next();
        const env = ctx === undefined ? getEnvVars() : bearerEnv(ctx);
        const settings = apiAuthSettings(ctx, env);
        const remoteAddress = remoteAddressFromRequest(c.req.raw, c.env);
        const forwardingHeaders = hasForwardingHeaders((name) => c.req.header(name));
        const local = isGenuinelyLocalIngress({
            listenerLoopback: settings.listenerLoopback,
            remoteAddress,
            hostHeader: c.req.header('host'),
            forwardingHeaders,
        });
        const targetProject = ctx?.cwd === undefined ? null : normalizeProjectPath(ctx.cwd);
        const authorization = c.req.header('authorization') ?? null;
        const cookie = c.req.header('cookie') ?? null;
        const url = new URL(c.req.url);
        const authorize = () =>
            authorizeApiRequest({
                projectGet: method === 'GET' ? url.pathname + url.search : undefined,
                authorization,
                cookie,
                local,
                localApi: settings.localApi,
                tokenEnv: settings.tokenEnv,
                env,
                targetProject,
                client: remoteAddress ?? 'unknown',
                route: `${method} ${path}`,
            });
        const outcome = authorize();
        if (!outcome.allowed) {
            return denialResponse(outcome.status ?? 401, outcome.reason);
        }
        c.set('apiPrincipal', outcome.principal);
        c.set('taskReader', outcome.reason === 'task-reader');
        c.set('summaryReader', outcome.reason === 'summary-reader');
        if (outcome.reason === 'task-reader' || outcome.reason === 'summary-reader') {
            c.header('X-Spur-Reader-Contract', '1');
            c.header('X-Spur-Server-Version', version);
            c.header('Cache-Control', 'private, no-store');
        }
        c.set('apiAuthRevalidate', () => authorize().allowed);
        recordDeprecatedLocalApiAccess(outcome.deprecation, (message, detail) => emitDeprecation(ctx, message, detail));
        return next();
    };
}

/** Mount the shared `/api/*` authorization middleware before any raw or typed route registration. */
export function mountApiAuth(app: { use: (path: string, handler: MiddlewareHandler) => unknown }, ctx?: ServerContext) {
    const handler = apiAuthMiddleware(ctx);
    app.use('/api/*', handler);
    app.use('/api', handler);
}

/** True while the credential that opened this protected stream still authorizes access. */
export function isApiStreamStillAuthorized(c: Context): boolean {
    const check = c.get('apiAuthRevalidate');
    return check === undefined ? true : check();
}
