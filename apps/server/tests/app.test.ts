import { describe, expect, test } from 'bun:test';
import { healthResponseSchema } from '@gobing-ai/spur-contracts';
import type { ApplicationRuntime } from '@gobing-ai/ts-infra/application';
import { createApp, generateOpenApiSpec } from '../src';
import worker from '../src/worker';
import { withApiAuth } from './helpers/api-auth';

describe('server app', () => {
    test('serves the liveness health endpoint through the Hono adapter', async () => {
        const response = await createApp().request('/api/health');
        const body = (await response.json()) as Record<string, unknown>;

        expect(response.status).toBe(200);
        expect(healthResponseSchema.safeParse(body).success).toBe(true);
        expect(body).toMatchObject({
            status: 'ok',
        });
        expect(typeof body.uptime_seconds).toBe('number');
        expect(typeof body.memory_rss_mb).toBe('number');
        expect(typeof body.memory_heap_mb).toBe('number');
    });

    test('derives OpenAPI from the oRPC contract', async () => {
        const spec = await generateOpenApiSpec();

        expect(spec.openapi).toBe('3.1.1');
        expect(spec.paths?.['/health']?.get?.summary).toBe('Read application health');
    });

    test('serves OpenAPI JSON, redirects root, and emits not-found responses', async () => {
        const app = withApiAuth(createApp());
        const rootResponse = await app.request('/');
        const specResponse = await app.request('/openapi.json');
        const apiMissingResponse = await app.request('/api/missing');
        const missingResponse = await app.request('/missing');

        expect(rootResponse.status).toBe(302);
        expect(specResponse.status).toBe(200);
        expect((await specResponse.json()) as Record<string, unknown>).toMatchObject({
            openapi: '3.1.1',
        });
        expect(apiMissingResponse.status).toBe(404);
        expect(missingResponse.status).toBe(404);
        expect(await missingResponse.json()).toEqual({ error: 'Not Found' });
    });

    test('serves the same app through the Worker entrypoint', async () => {
        const response = await worker.fetch(new Request('https://spur.test/api/health'), {});

        expect(response.status).toBe(200);
    });

    test('threads ApplicationRuntime logger into Hono context when provided', async () => {
        // Minimal ApplicationRuntime shape — only the fields createApp reads.
        const mockRt = {
            config: {} as unknown,
            appConfig: undefined,
            logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
            events: { emit: () => {}, on: () => {}, off: () => {} },
            db: undefined,
            pluginHost: {} as unknown,
            stop: async () => {},
        } as unknown as ApplicationRuntime;

        const app = createApp(mockRt);
        const response = await app.request('/api/health');

        expect(response.status).toBe(200);
    });
});
