import { getEnvVar } from '@gobing-ai/spur-config';
import type { ApplicationRuntime } from '@gobing-ai/ts-infra/application';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import type { ServerContext } from '../context';
import { mountApiAuth } from './api-auth';
import { contextInjector } from './context-injector';
import { globalErrorHandler } from './error-handler';
import { requestId } from './request-id';
import { requestLogger } from './request-logger';

/** Parse a comma-separated CORS origins string into a trimmed, non-empty string array. */
export const trimOrigins = (origins: string): string[] =>
    origins
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

/**
 * Mount the cross-cutting middleware pipeline on a Hono app in the
 * load-bearing order defined by design §2.2.
 *
 * Order is fixed — a reorder is a design-doc change first (invariant #7):
 *
 * 1. `secureHeaders`  — security headers on every response (existing)
 * 2. `cors`           — configurable origins; default same-origin (R2). Preflight
 *    OPTIONS succeed before requestId.
 * 3. `csrf`           — reject cross-origin state-changing requests. MUST follow
 *    `cors`, which answers preflight OPTIONS itself and never calls `next()`.
 * 4. `requestId`      — UUID v4 into `c.var.requestId`
 * 5. `bodyLimit`      — reject oversized bodies before oRPC parse (default 1 MiB)
 * 6. `requestLogger`  — structured log: method/path/status/duration/requestId
 * 7. `errorHandler`   — registered as app.onError() (Hono v4 catches at compose level)
 * 8. `compress`       — gzip/deflate for JSON responses
 * 9. `contextInjector`— sets `c.var.rt` (ServerContext lands in 0073)
 *
 * CORS default (R2): when `SPUR_CORS_ORIGINS` is unset, the default is **same-origin**
 * — no cross-origin is allowed (the allowlist is empty, so no `Access-Control-Allow-Origin`
 * is emitted for foreign origins). A wildcard (`*`) is NEVER the default: the single-operator
 * board is same-origin, and an exposed Worker must not blanket-allow every origin. Set
 * `SPUR_CORS_ORIGINS` to an explicit comma-separated allowlist to permit cross-origin clients.
 *
 * CSRF: CORS is not a request-blocking control — it governs whether a response may be
 * *read*, not whether the request runs. A cross-origin `POST` with a form-element
 * content-type (`text/plain`, `multipart/form-data`, `application/x-www-form-urlencoded`,
 * or none at all) is a "simple request": no preflight, so it reaches the handler and its
 * side effect happens even though the attacker cannot read the reply. That matters here
 * because the API is unauthenticated by design (single local operator) and exposes
 * process control — `POST /api/agents/:id/{start,stop}` and, since `c.req.json()`
 * parses the body without checking Content-Type, `POST /api/processes/:id/stdin`,
 * which writes a line into a running agent's stdin. Binding to localhost does not help:
 * the operator's own browser can reach it. `csrf()` closes this by requiring a same-origin
 * `Origin` / `Sec-Fetch-Site` on exactly those request shapes; JSON-typed API calls are
 * unaffected, so the board (same-origin) and CLI clients keep working.
 */
export function mountMiddleware(app: Hono, appRt?: ApplicationRuntime, ctx?: ServerContext): void {
    const rawOrigins = getEnvVar('SPUR_CORS_ORIGINS');
    const corsOrigins = rawOrigins ? trimOrigins(rawOrigins) : [];

    app.use('*', secureHeaders());
    // Same-origin default (R2): an empty allowlist means no foreign origin is echoed back.
    app.use('*', cors({ origin: corsOrigins }));
    // Mirror the CORS allowlist: same-origin is always trusted, and any origin the
    // operator explicitly opted into via SPUR_CORS_ORIGINS is trusted too. With the
    // allowlist empty (the default) this reduces to csrf()'s stock same-origin rule.
    const csrfGuard = csrf({
        origin: (origin, c) => origin === new URL(c.req.url).origin || corsOrigins.includes(origin),
    });
    app.use('*', async (c, next) => {
        // `/a2a/*` is exempt (feature G9, task 1336): every A2A route is bearer-authenticated, and a
        // header token is exactly what a cross-site simple request cannot set, so the CSRF rule
        // protects nothing there. It also BREAKS the client — the unmodified `a2a` CLI sends no
        // Content-Type on `task cancel`, which is the shape csrf() rejects with a 403.
        if (c.req.path.startsWith('/a2a/')) return next();
        // `/mcp` is exempt (feature B9, task 1372): the embedded MCP endpoint is bearer-only
        // (server.auth.tokenEnv) and is called machine-to-machine with JSON-RPC bodies — the same
        // shape csrf() rejects, and the token header is unforgeable cross-site.
        if (c.req.path === '/mcp') return next();
        return csrfGuard(c, next);
    });
    app.use('*', requestId());
    app.use('*', bodyLimit({ maxSize: 1_048_576 })); // 1 MiB
    if (appRt) {
        app.use('*', requestLogger(appRt));
    }
    app.onError(globalErrorHandler);
    app.use('*', compress());
    if (appRt) {
        app.use('*', contextInjector(appRt));
    }
    // G93 1705: shared `/api/*` authorization mounts here, before raw modules and typed oRPC.
    mountApiAuth(app, ctx);
}
