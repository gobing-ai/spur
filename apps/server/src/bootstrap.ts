import { join } from 'node:path';
import type { ApplicationRuntime } from '@gobing-ai/ts-infra/application';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import { Hono } from 'hono';
import type { ServerContext } from './context';
import { encodeDomainErrorBody, toDomainORPCError } from './middleware/error-handler';
import { mountMiddleware } from './middleware/pipeline';
import { registerModules } from './modules/registry';
import { generateOpenApiSpec } from './openapi';
import { createRouter } from './router';

declare module 'hono' {
    interface ContextVariableMap {
        rt: ApplicationRuntime;
        ctx: ServerContext;
        requestId: string;
    }
}

export type { ApplicationRuntime, LoggingOptions } from '@gobing-ai/ts-infra/application';
export type { ServerBootConfig } from './server-config';
export { serverBootstrapConfig } from './server-config';
/**
 * Create the Hono app that mounts middleware, oRPC API, static assets, and SPA fallback.
 *
 * Stand-alone (no appRt): redirects / → /api/health.
 * With webDistPath: serves static files from webDistPath, with SPA fallback to index.html.
 */
export function createApp(appRt?: ApplicationRuntime, opts?: { fs?: FileSystem; ctx?: ServerContext }): Hono {
    const app = new Hono();
    const ctx: ServerContext | undefined = opts?.ctx;
    mountMiddleware(app, appRt, ctx);
    let cachedOpenApiSpec: Promise<Awaited<ReturnType<typeof generateOpenApiSpec>>> | undefined;
    app.get('/openapi.json', async (c) => {
        cachedOpenApiSpec ??= generateOpenApiSpec({});
        return c.json(await cachedOpenApiSpec);
    });
    const webDistPath = ctx?.webDistPath;

    registerModules(app, ctx);

    // ── oRPC handler for /api/* ──
    const router = createRouter(ctx);
    const oapiHandler = new OpenAPIHandler(router, {
        // oRPC serializes procedure errors itself, so `globalErrorHandler` never
        // sees them. Carry the typed domain errors to the same documented
        // status + `{ ok: false, error }` envelope the Hono path emits (R4/1137).
        clientInterceptors: [
            async ({ next }) => {
                try {
                    return await next();
                } catch (err) {
                    throw toDomainORPCError(err) ?? err;
                }
            },
        ],
        customErrorResponseBodyEncoder: (error) => encodeDomainErrorBody(error),
    });
    app.use('/api/*', async (c, next) => {
        if (ctx) c.set('ctx', ctx);
        const { matched, response } = await oapiHandler.handle(c.req.raw, {
            prefix: '/api',
            // `request` is for procedures whose answer depends on how the caller reached the server
            // (the Integrations status read builds absolute URLs and reads the gateway's forwarded
            // pair, 1423 R5). It is the inbound request, never a forwarded one.
            context: appRt
                ? { logger: appRt.logger, events: appRt.events, db: appRt.db, request: c.req.raw }
                : { request: c.req.raw },
        });
        if (matched) {
            if (c.req.path === '/api/project/files' || c.req.path === '/api/project/files/preview') {
                response.headers.set('Cache-Control', 'no-store');
            }
            return c.newResponse(response.body, response);
        }
        return next();
    });

    // ── Static asset serving + SPA fallback (local Bun only) ──
    if (webDistPath) {
        // Static file serving: try exact file match BEFORE other handlers
        app.use('*', async (c, next) => {
            const pathname = c.req.path === '/' ? '/index.html' : c.req.path;
            try {
                const file = Bun.file(join(webDistPath, pathname));
                if (await file.exists()) {
                    // Bun.file().type resolves the MIME from the extension — covers
                    // js/css/svg/woff2/png/ico, not just html/json. Browsers reject
                    // ES modules served without a JS content-type, so this matters
                    // for the real Vite board build (W5).
                    const headers = new Headers({ 'content-type': file.type });
                    return new Response(file.stream(), { headers });
                }
            } catch {
                // file error — let next handlers try
            }
            await next();
        });
        // SPA fallback + API/protocol 404: runs only when nothing matched (including static file check
        // above). A disabled A2A or MCP listener mounts no route, and its client must see a 404, not HTML.
        app.notFound(async (c) => {
            const path = c.req.path;
            if (path.startsWith('/api') || path.startsWith('/a2a/') || path === '/mcp') {
                return c.json({ error: 'Not Found' }, 404);
            }
            try {
                const indexFile = Bun.file(join(webDistPath, 'index.html'));
                if (await indexFile.exists()) {
                    return new Response(indexFile.stream(), {
                        headers: { 'content-type': 'text/html; charset=utf-8' },
                    });
                }
            } catch {
                // index.html missing — fall through
            }
            return c.json({ error: 'Not Found' }, 404);
        });
    } else {
        app.get('/', (c) => c.redirect('/api/health'));
        app.notFound((c) => c.json({ error: 'Not Found' }, 404));
    }

    return app;
}
