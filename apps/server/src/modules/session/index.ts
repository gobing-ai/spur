import {
    handleBoardSessionDelete,
    handleBoardSessionPost,
    hasForwardingHeaders,
    isGenuinelyLocalIngress,
    remoteAddressFromRequest,
} from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { Context, Hono } from 'hono';
import type { ServerContext } from '../../context';
import { apiAuthSettings } from '../../middleware/api-auth';
import { bearerEnv } from '../../middleware/bearer-guard';
import type { ServerModule } from '../types';

/**
 * Board session exchange (G93 1706 R1/R2/R4): `POST /api/session` trades an operator, local or
 * `api`-scoped caller credential for the HttpOnly session cookie; `DELETE /api/session` clears it.
 * The API gate (1705) reserves both routes; the exchange owns its credential check, origin check
 * and failed-attempt throttle.
 */
export const sessionModule: ServerModule = {
    name: 'session',

    mount(app: Hono, ctx: ServerContext | undefined): void {
        const endpointInput = (c: Context) => {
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
            return {
                request: c.req.raw,
                env,
                tokenEnv: settings.tokenEnv,
                local,
                targetProject: ctx?.cwd ?? null,
                // A proxied request's real client is throttled at its ingress (the gateway); only
                // the direct server ingress throttles by its own socket peer here.
                clientIdentity: forwardingHeaders ? null : (remoteAddress ?? 'unknown'),
            };
        };

        app.post('/api/session', (c) => handleBoardSessionPost(endpointInput(c)));
        app.delete('/api/session', (c) => handleBoardSessionDelete(endpointInput(c)));
    },
};
