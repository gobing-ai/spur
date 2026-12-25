import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';

/**
 * Test harness helper for legacy in-process app tests (G93 1705): Hono's `app.request`/`app.fetch`
 * have no Bun socket peer context, so suites exercising handlers present the synthetic unified
 * operator credential. Tests proving missing/external ingress omission MUST use explicit
 * env/requests instead of this helper.
 */
export const TEST_OPERATOR_TOKEN = 'synthetic-test-api-operator-token-1705';

export const TEST_AUTH_ENV: Record<string, string> = {
    SPUR_AUTH_TOKEN_ENV: 'SPUR_TEST_API_OPERATOR',
    SPUR_TEST_API_OPERATOR: TEST_OPERATOR_TOKEN,
};

type AppFetch = (...args: never[]) => Response | Promise<Response>;

/** Override one Hono app's `fetch` to add the synthetic operator bearer when absent. */
export function withApiAuth<T extends { fetch: AppFetch }>(app: T): T {
    const original = app.fetch.bind(app) as unknown as (
        request: Request,
        env?: unknown,
        executionCtx?: unknown,
    ) => Response | Promise<Response>;
    app.fetch = (async (request: Request, env?: unknown, executionCtx?: unknown) => {
        const headers = new Headers(request.headers);
        if (!headers.has('host')) headers.set('host', new URL(request.url).host);
        // G94: the default localApi policy is require, so legacy handler tests present the synthetic
        // unified operator credential unless they test omission. Configure it only for this request
        // so tests that assert an unconfigured environment stay hermetic.
        if (!headers.has('authorization')) headers.set('authorization', `Bearer ${TEST_OPERATOR_TOKEN}`);
        const previous = new Map<string, string | undefined>();
        for (const [name, value] of Object.entries(TEST_AUTH_ENV)) {
            previous.set(name, getEnvVar(name));
            setEnvVar(name, value);
        }
        try {
            // In-process Hono calls have no Bun socket peer context; simulate the local listener so
            // legacy handler tests exercise their handlers under authenticated local ingress.
            const nextEnv = env ?? { requestIP: () => ({ address: '127.0.0.1' }) };
            return await original(new Request(request, { headers }), nextEnv, executionCtx);
        } finally {
            for (const [name, value] of previous) {
                if (value === undefined) removeEnvVar(name);
                else setEnvVar(name, value);
            }
        }
    }) as unknown as T['fetch'];
    return app;
}
