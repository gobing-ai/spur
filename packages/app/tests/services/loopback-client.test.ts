import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureLocalToken } from '../../src/services/local-token';
import {
    isLoopbackHttpUrl,
    loopbackAuthHeaders,
    loopbackAuthorization,
    loopbackFetch,
} from '../../src/services/loopback-client';

function tempHome(): { home: string; token: string } {
    const root = mkdtempSync(join(tmpdir(), 'spur-loopback-client-'));
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    return { home, token: ensureLocalToken({ HOME: home }) };
}

function captureFetch(result: Response = new Response('ok')): {
    calls: Array<{ input: unknown; init: RequestInit | undefined }>;
    impl: typeof fetch;
} {
    const calls: Array<{ input: unknown; init: RequestInit | undefined }> = [];
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ input, init });
        return result.clone();
    }) as unknown as typeof fetch;
    return { calls, impl };
}

describe('loopback client helper (G93 1705 R5)', () => {
    test('classifies only loopback http(s) URLs as trusted targets', () => {
        for (const url of ['http://localhost:3000/api/health', 'http://127.0.0.1:9/x', 'http://[::1]:3000/y']) {
            expect([url, isLoopbackHttpUrl(url)]).toEqual([url, true]);
        }
        for (const url of [
            'http://example.com/x',
            'https://board.example.com/api',
            'http://192.168.1.10:3000/x',
            'ftp://localhost/x',
            'not a url',
        ]) {
            expect([url, isLoopbackHttpUrl(url)]).toEqual([url, false]);
        }
    });

    test('adds the machine-local bearer only to a loopback target and preserves an explicit one', () => {
        const { home, token } = tempHome();
        const env = { HOME: home };
        expect(loopbackAuthorization('http://localhost:3000/x', { env })).toBe(`Bearer ${token}`);
        expect(loopbackAuthHeaders('http://localhost:3000/x', { env })).toEqual({
            authorization: `Bearer ${token}`,
        });
        expect(loopbackAuthorization('http://example.test/x', { env })).toBeNull();
        expect(loopbackAuthHeaders('http://example.test/x', { env })).toEqual({});
        expect(loopbackAuthorization('http://localhost:3000/x', { env, token: null })).toBeNull();
        expect(loopbackAuthorization('http://localhost:3000/x', { env: {} })).toBeNull();
    });

    test('loopbackFetch attaches the token and refuses redirects; external targets pass through untouched', async () => {
        const { home, token } = tempHome();
        const local = captureFetch();
        const loopbackClient = loopbackFetch(local.impl, { env: { HOME: home } });
        await loopbackClient('http://localhost:3000/api/project');
        const localInit = local.calls[0]?.init;
        expect(new Headers(localInit?.headers).get('authorization')).toBe(`Bearer ${token}`);
        expect(localInit?.redirect).toBe('error');

        const external = captureFetch();
        const externalClient = loopbackFetch(external.impl, { env: { HOME: home } });
        await externalClient('http://board.example.com/api/project', { headers: { accept: 'application/json' } });
        const externalInit = external.calls[0]?.init;
        expect(new Headers(externalInit?.headers).get('authorization')).toBeNull();
        expect(externalInit?.redirect).toBeUndefined();

        const explicit = captureFetch();
        await loopbackFetch(explicit.impl, { env: { HOME: home } })('http://127.0.0.1:3000/x', {
            headers: { Authorization: 'Bearer caller-token' },
        });
        expect(new Headers(explicit.calls[0]?.init?.headers).get('authorization')).toBe('Bearer caller-token');
    });

    test('Request inputs keep their shape and send no credential when none resolves', async () => {
        const { home, token } = tempHome();
        const withToken = captureFetch();
        await loopbackFetch(withToken.impl, { env: { HOME: home } })(
            new Request('http://localhost:3000/api/tasks', { method: 'POST', body: '{}' }),
        );
        expect(new Headers(withToken.calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${token}`);

        const bare = captureFetch();
        await loopbackFetch(bare.impl, { env: {} })(new Request('http://localhost:3000/api/tasks'));
        expect(bare.calls[0]?.init).toBeUndefined();

        const withInit = captureFetch();
        await loopbackFetch(withInit.impl, { env: {} })(
            new Request('http://localhost:3000/api/tasks', { method: 'POST' }),
            { headers: { accept: 'application/json' } },
        );
        expect(new Headers(withInit.calls[0]?.init?.headers).get('accept')).toBe('application/json');
        expect(new Headers(withInit.calls[0]?.init?.headers).get('authorization')).toBeNull();
    });
});
