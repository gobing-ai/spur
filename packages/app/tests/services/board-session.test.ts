import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import {
    BOARD_SESSION_COOKIE_NAME,
    BOARD_SESSION_MAX_AGE_SECONDS,
    handleBoardSessionDelete,
    handleBoardSessionPost,
    isCrossSiteCookieWrite,
    issueBoardSession,
    readBoardSessionCookie,
    serializeBoardSessionClearCookie,
    serializeBoardSessionCookie,
    verifyBoardSession,
} from '../../src/services/board-session';
import { issueCaller, revokeCaller, rotateCaller } from '../../src/services/caller-registry';
import { ensureLocalToken, localTokenPath } from '../../src/services/local-token';
import { resetSessionSignInRateLimiterForTests } from '../../src/services/session-rate-limit';

const NOW = 1_700_000_000_000;

interface Fixture {
    root: string;
    home: string;
    localToken: string;
    registryPath: string;
    projectsFile: string;
    env: Record<string, string>;
}

function fixture(): Fixture {
    resetSessionSignInRateLimiterForTests();
    const root = mkdtempSync(join(tmpdir(), 'spur-board-session-'));
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    const localToken = ensureLocalToken({ HOME: home });
    const registryPath = join(root, 'callers.json');
    const projectsFile = join(root, 'projects.json');
    writeFileSync(
        projectsFile,
        JSON.stringify({
            schema_version: 1,
            projects: [{ name: 'alpha', path: root, host: 'localhost', port: 0, prefix: '/alpha' }],
        }),
    );
    return {
        root,
        home,
        localToken,
        registryPath,
        projectsFile,
        env: {
            HOME: home,
            SPUR_CALLERS_FILE: registryPath,
            SPUR_PROJECTS_FILE: projectsFile,
            SPUR_AUTH_TOKEN_ENV: 'OP',
            OP: 'operator-token-value',
        },
    };
}

function issueWithRegisteredProject<T>(f: Fixture, fn: () => T): T {
    const previous = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_PROJECTS_FILE', f.projectsFile);
    try {
        return fn();
    } finally {
        if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previous);
    }
}

function cookieRequest(method: string, cookie: string, options: { origin?: string; url?: string } = {}): Request {
    const headers = new Headers({ host: 'localhost:4000', cookie });
    if (options.origin !== undefined) headers.set('origin', options.origin);
    if (method === 'POST') headers.set('content-type', 'application/json');
    return new Request(options.url ?? 'http://localhost:4000/api/session', { method, headers });
}

describe('board session issuing and verification (G93 1706 R1/R2/R3)', () => {
    test('operator credential issues a 12-hour session that verifies from the shared credential', () => {
        const f = fixture();
        const issued = issueBoardSession({
            token: f.env.OP as string,
            local: false,
            env: f.env,
            tokenEnv: 'OP',
            now: NOW,
        });
        expect(issued).not.toBeNull();
        const issuedValue = issued?.value ?? '';
        expect(issued?.claims).toMatchObject({
            v: 1,
            source: 'operator',
            principal: 'operator',
            iat: NOW,
            exp: NOW + BOARD_SESSION_MAX_AGE_SECONDS * 1000,
        });
        const principal = verifyBoardSession(issuedValue, {
            env: f.env,
            tokenEnv: 'OP',
            local: false,
            now: NOW + 1000,
        });
        expect(principal).toMatchObject({ callerId: 'operator', legacyOperator: true });

        // A changed signature byte or payload is rejected; operator credential rotation ends access.
        const [payload, signature] = issuedValue.split('.') as [string, string];
        expect(
            verifyBoardSession(`${payload.slice(0, -1)}${payload.endsWith('A') ? 'B' : 'A'}.${signature}`, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                now: NOW,
            }),
        ).toBeNull();
        expect(
            verifyBoardSession(`${payload}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                now: NOW,
            }),
        ).toBeNull();
        expect(
            verifyBoardSession(issuedValue, {
                env: { ...f.env, OP: 'rotated-operator-token' },
                tokenEnv: 'OP',
                local: false,
                now: NOW,
            }),
        ).toBeNull();
        expect(
            verifyBoardSession(issuedValue, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                now: NOW + BOARD_SESSION_MAX_AGE_SECONDS * 1000 + 1,
            }),
        ).toBeNull();
    });

    test('local token is accepted only locally and is signed from the machine-local secret when no operator token exists', () => {
        const f = fixture();
        const env = { ...f.env };
        delete env.OP;
        const issued = issueBoardSession({ token: f.localToken, local: true, env, tokenEnv: 'OP', now: NOW });
        expect(issued?.claims).toMatchObject({ source: 'local', principal: 'operator' });
        expect(
            verifyBoardSession(issued?.value as string, { env, tokenEnv: 'OP', local: true, now: NOW + 1 }),
        ).toMatchObject({ callerId: 'operator' });

        // Local-token exchange is refused from external ingress.
        expect(issueBoardSession({ token: f.localToken, local: false, env, tokenEnv: 'OP', now: NOW })).toBeNull();
        // The local session is not accepted from external ingress either.
        expect(verifyBoardSession(issued?.value as string, { env, tokenEnv: 'OP', local: false, now: NOW })).toBeNull();
        // Rotating the local token ends the session.
        chmodSync(localTokenPath({ HOME: f.home }), 0o600);
        rmSync(localTokenPath({ HOME: f.home }));
        const rotated = ensureLocalToken({ HOME: f.home });
        expect(rotated).not.toBe(f.localToken);
        expect(verifyBoardSession(issued?.value as string, { env, tokenEnv: 'OP', local: true, now: NOW })).toBeNull();
    });

    test('api-scoped caller sessions honor project limits and end on rotation, revocation, expiry or scope loss', () => {
        const f = fixture();
        const caller = issueWithRegisteredProject(f, () =>
            issueCaller({
                callerId: 'api-reader',
                scopes: ['api'],
                projects: [f.root],
                registryPath: f.registryPath,
                now: NOW,
                expiresAt: new Date(NOW + 60_000).toISOString(),
            }),
        );
        const issued = issueBoardSession({
            token: caller.token,
            local: false,
            env: f.env,
            tokenEnv: 'OP',
            targetProject: f.root,
            now: NOW,
        });
        expect(issued?.claims).toMatchObject({
            source: 'caller',
            principal: 'api-reader',
            scopes: ['api'],
        });
        expect(issued?.claims.projects).toHaveLength(1);
        expect(
            verifyBoardSession(issued?.value as string, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                targetProject: f.root,
                now: NOW + 1000,
            }),
        ).toMatchObject({ callerId: 'api-reader', scopes: ['api'] });
        expect(
            verifyBoardSession(issued?.value as string, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                targetProject: f.root,
                now: NOW + 1000,
            })?.projects,
        ).toHaveLength(1);

        // A different project is outside the caller's restriction.
        expect(
            issueBoardSession({
                token: caller.token,
                local: false,
                env: f.env,
                tokenEnv: 'OP',
                targetProject: '/elsewhere',
                now: NOW,
            }),
        ).toBeNull();
        expect(
            verifyBoardSession(issued?.value as string, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                targetProject: '/elsewhere',
                now: NOW,
            }),
        ).toBeNull();

        // Rotation changes the credential generation; revocation removes the record.
        rotateCaller('api-reader', f.registryPath);
        expect(
            verifyBoardSession(issued?.value as string, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                now: NOW + 1000,
            }),
        ).toBeNull();
        revokeCaller('api-reader', f.registryPath);
        expect(
            verifyBoardSession(issued?.value as string, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                now: NOW + 1000,
            }),
        ).toBeNull();

        // Caller expiry ends access even while the signed claim has time left.
        const short = issueCaller({
            callerId: 'api-expiring',
            scopes: ['api'],
            registryPath: f.registryPath,
            now: NOW,
            expiresAt: new Date(NOW + 500).toISOString(),
        });
        const shortSession = issueBoardSession({
            token: short.token,
            local: false,
            env: f.env,
            tokenEnv: 'OP',
            now: NOW,
        });
        expect(
            verifyBoardSession(shortSession?.value as string, {
                env: f.env,
                tokenEnv: 'OP',
                local: false,
                now: NOW + 600,
            }),
        ).toBeNull();

        // A caller without the api scope cannot sign in at all.
        const mcpOnly = issueCaller({
            callerId: 'mcp-only',
            scopes: ['mcp:read'],
            registryPath: f.registryPath,
            now: NOW,
            expiresAt: '2999-01-01T00:00:00.000Z',
        });
        expect(
            issueBoardSession({ token: mcpOnly.token, local: true, env: f.env, tokenEnv: 'OP', now: NOW }),
        ).toBeNull();
    });
});

describe('session cookie attributes and exchange responses (G93 1706 R1/R4)', () => {
    test('cookie is host-only HttpOnly SameSite=Strict path / with a 12h max-age; Secure only on HTTPS', () => {
        const plain = serializeBoardSessionCookie('v', { secure: false });
        expect(plain).toBe(
            `${BOARD_SESSION_COOKIE_NAME}=v; Path=/; Max-Age=${BOARD_SESSION_MAX_AGE_SECONDS}; HttpOnly; SameSite=Strict`,
        );
        expect(plain).not.toContain('Domain=');
        expect(plain).not.toContain('Secure');
        const secure = serializeBoardSessionCookie('v', { secure: true });
        expect(secure).toEndWith('; Secure');
        const clear = serializeBoardSessionClearCookie({ secure: false });
        expect(clear).toContain('Max-Age=0');
        expect(clear).not.toContain('v');
    });

    test('POST exchanges a credential for a cookie and failure stays generic and rate limited', async () => {
        const f = fixture();
        const post = (token: string, headers: Record<string, string> = {}) =>
            handleBoardSessionPost({
                request: new Request('http://localhost:4000/api/session', {
                    method: 'POST',
                    headers: { host: 'localhost:4000', 'content-type': 'application/json', ...headers },
                    body: JSON.stringify({ token }),
                }),
                env: f.env,
                tokenEnv: 'OP',
                local: true,
                clientIdentity: '127.0.0.1',
                now: NOW,
            });
        const ok = await post(f.env.OP as string);
        expect(ok.status).toBe(204);
        expect(ok.headers.get('cache-control')).toBe('no-store');
        const cookie = ok.headers.get('set-cookie') as string;
        expect(cookie).toContain(`${BOARD_SESSION_COOKIE_NAME}=`);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Strict');
        expect(cookie).toContain('Max-Age=43200');
        expect(cookie).not.toContain('Secure');
        const value = readBoardSessionCookie(`other=1; ${cookie.split(';')[0] as string}`);
        expect(value).toBeDefined();
        expect(
            verifyBoardSession(value as string, { env: f.env, tokenEnv: 'OP', local: true, now: NOW }),
        ).toMatchObject({ callerId: 'operator' });

        const secure = await handleBoardSessionPost({
            request: new Request('http://localhost:4000/api/session', {
                method: 'POST',
                headers: {
                    host: 'localhost:4000',
                    'content-type': 'application/json',
                    'x-forwarded-proto': 'https',
                },
                body: JSON.stringify({ token: f.env.OP }),
            }),
            env: f.env,
            tokenEnv: 'OP',
            local: false,
            clientIdentity: null,
            now: NOW,
        });
        expect(secure.headers.get('set-cookie')).toContain('; Secure');

        // Failures say nothing about which check failed and are rate limited after the budget.
        const statuses: number[] = [];
        const bodies: string[] = [];
        for (let attempt = 0; attempt < 6; attempt += 1) {
            const failed = await post(`wrong-token-${attempt}`);
            statuses.push(failed.status);
            bodies.push(await failed.text());
        }
        expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
        expect(statuses[5]).toBe(429);
        expect(new Set(bodies.slice(0, 5)).size).toBe(1);
        expect(bodies[0]).not.toContain('wrong-token');
        expect(bodies[0]).toEqual(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'sign-in failed' } }));
    });

    test('cross-site cookie writes are refused and DELETE clears the cookie', async () => {
        const f = fixture();
        const crossSite = await handleBoardSessionPost({
            request: new Request('http://localhost:4000/api/session', {
                method: 'POST',
                headers: {
                    host: 'localhost:4000',
                    origin: 'https://evil.test',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ token: f.env.OP }),
            }),
            env: f.env,
            tokenEnv: 'OP',
            local: true,
            clientIdentity: null,
            now: NOW,
        });
        expect(crossSite.status).toBe(403);
        expect(
            isCrossSiteCookieWrite(
                new Request('http://localhost:4000/api/session', {
                    method: 'DELETE',
                    headers: { origin: 'https://evil.test' },
                }),
            ),
        ).toBeTrue();
        expect(isCrossSiteCookieWrite(cookieRequest('POST', 'a=b', { origin: 'http://localhost:4000' }))).toBeFalse();

        const clear = handleBoardSessionDelete({
            request: new Request('http://localhost:4000/api/session', {
                method: 'DELETE',
                headers: { host: 'localhost:4000', origin: 'http://localhost:4000' },
            }),
            env: f.env,
            tokenEnv: 'OP',
            local: true,
        });
        expect(clear.status).toBe(204);
        expect(clear.headers.get('set-cookie')).toContain('Max-Age=0');
        const refused = handleBoardSessionDelete({
            request: new Request('http://localhost:4000/api/session', {
                method: 'DELETE',
                headers: { host: 'localhost:4000', origin: 'https://evil.test' },
            }),
            env: f.env,
            tokenEnv: 'OP',
            local: true,
        });
        expect(refused.status).toBe(403);
    });
});
