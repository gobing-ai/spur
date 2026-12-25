import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import {
    authorizeApiRequest,
    isCredentialedOutcome,
    recordDeprecatedLocalApiAccess,
    resetLocalApiDeprecationLedgerForTests,
} from '../../src/services/api-auth';
import { issueCaller } from '../../src/services/caller-registry';
import { ensureLocalToken } from '../../src/services/local-token';

function setup(): {
    root: string;
    home: string;
    localToken: string;
    registryPath: string;
    projectsFile: string;
    env: Record<string, string>;
} {
    const root = mkdtempSync(join(tmpdir(), 'spur-api-auth-1900-'));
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

function issueWithRegisteredProject<T>(s: ReturnType<typeof setup>, fn: () => T): T {
    const previous = getEnvVar('SPUR_PROJECTS_FILE');
    setEnvVar('SPUR_PROJECTS_FILE', s.projectsFile);
    try {
        return fn();
    } finally {
        if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
        else setEnvVar('SPUR_PROJECTS_FILE', previous);
    }
}

describe('shared /api/* authorization (G93 1705 R1/R2/R3/R6)', () => {
    test('operator and api-scoped caller credentials authorize any locality', () => {
        const s = setup();
        const operator = authorizeApiRequest({
            authorization: 'Bearer operator-token-value',
            local: false,
            localApi: 'require',
            tokenEnv: 'OP',
            env: s.env,
            route: 'GET /api/project',
        });
        expect(operator).toMatchObject({ allowed: true, reason: 'operator', principal: { callerId: 'operator' } });
        expect(isCredentialedOutcome(operator)).toBe(true);

        const caller = issueWithRegisteredProject(s, () =>
            issueCaller({
                callerId: 'api-reader',
                scopes: ['api'],
                projects: [s.root],
                registryPath: s.registryPath,
                now: 1_700_000_000_000,
                expiresAt: '2999-01-01T00:00:00.000Z',
            }),
        );
        const allowed = authorizeApiRequest({
            authorization: `Bearer ${caller.token}`,
            local: false,
            localApi: 'require',
            env: s.env,
            targetProject: s.root,
            route: 'GET /api/project',
        });
        expect(allowed).toMatchObject({ allowed: true, reason: 'caller', principal: { callerId: 'api-reader' } });
    });

    test('scope and project mismatch are refused, never downgraded to warn', () => {
        const s = setup();
        const noScope = issueCaller({
            callerId: 'mcp-only',
            scopes: ['mcp:read'],
            registryPath: s.registryPath,
            expiresAt: '2999-01-01T00:00:00.000Z',
        });
        const scoped = issueWithRegisteredProject(s, () =>
            issueCaller({
                callerId: 'project-api',
                scopes: ['api'],
                projects: [s.root],
                registryPath: s.registryPath,
                expiresAt: '2999-01-01T00:00:00.000Z',
            }),
        );
        expect(
            authorizeApiRequest({
                authorization: `Bearer ${noScope.token}`,
                local: true,
                localApi: 'warn',
                env: s.env,
                route: 'GET /api/project',
            }),
        ).toMatchObject({ allowed: false, status: 403, reason: 'insufficient-scope' });

        expect(
            authorizeApiRequest({
                authorization: `Bearer ${scoped.token}`,
                local: true,
                localApi: 'warn',
                env: s.env,
                targetProject: '/somewhere/else',
                route: 'GET /api/project',
            }),
        ).toMatchObject({ allowed: false, status: 403, reason: 'project-forbidden' });

        expect(
            authorizeApiRequest({
                authorization: 'Bearer not-a-valid-token',
                local: true,
                localApi: 'warn',
                env: s.env,
                route: 'GET /api/project',
            }),
        ).toMatchObject({ allowed: false, status: 401, reason: 'invalid-credential' });
    });

    test('machine-local token is accepted only from strictly local ingress', () => {
        const s = setup();
        expect(
            authorizeApiRequest({
                authorization: `Bearer ${s.localToken}`,
                local: true,
                localApi: 'require',
                env: s.env,
                route: 'GET /api/project',
            }),
        ).toMatchObject({ allowed: true, reason: 'local-token' });
        expect(
            authorizeApiRequest({
                authorization: `Bearer ${s.localToken}`,
                local: false,
                localApi: 'warn',
                env: s.env,
                route: 'GET /api/project',
            }),
        ).toMatchObject({ allowed: false, status: 401, reason: 'invalid-credential' });
    });

    test('uncredentialed local calls warn or refuse by policy; external always refuses', () => {
        const s = setup();
        resetLocalApiDeprecationLedgerForTests();
        const warned = authorizeApiRequest({
            authorization: null,
            local: true,
            localApi: 'warn',
            env: s.env,
            client: '127.0.0.1',
            route: 'GET /api/projects',
        });
        expect(warned.allowed).toBe(true);
        expect(warned.reason).toBe('local-warn');
        expect(warned.principal?.callerId).toBe('anonymous');
        expect(isCredentialedOutcome(warned)).toBe(false);
        expect(warned.deprecation).toEqual({
            key: '127.0.0.1|GET /api/projects',
            client: '127.0.0.1',
            route: 'GET /api/projects',
        });

        expect(
            authorizeApiRequest({
                local: true,
                localApi: 'require',
                env: s.env,
                route: 'GET /api/projects',
            }),
        ).toMatchObject({ allowed: false, status: 401, reason: 'local-require' });

        expect(
            authorizeApiRequest({
                local: false,
                localApi: 'warn',
                env: s.env,
                route: 'GET /api/projects',
            }),
        ).toMatchObject({ allowed: false, status: 401, reason: 'missing-credential' });

        const records: Array<{ message: string; detail: Record<string, unknown> }> = [];
        const emit = (message: string, detail: Record<string, unknown>) => records.push({ message, detail });
        recordDeprecatedLocalApiAccess(warned.deprecation, emit);
        recordDeprecatedLocalApiAccess(warned.deprecation, emit);
        expect(records).toHaveLength(1);
        expect(records[0]?.message).toContain('server.auth.localApi: require');
        expect(records[0]?.detail).toMatchObject({
            deprecated: 'server.auth.localApi',
            route: 'GET /api/projects',
            client: '127.0.0.1',
        });
        expect(JSON.stringify(records)).not.toContain(s.localToken);
        recordDeprecatedLocalApiAccess(undefined, emit);
        expect(records).toHaveLength(1);
    });
});
