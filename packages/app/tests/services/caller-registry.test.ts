import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import {
    CallerRegistryError,
    callerRegistryPath,
    hasCallerScope,
    issueCaller,
    operatorPrincipal,
    resolveCallerToken,
    revokeCaller,
    rotateCaller,
} from '../../src/services/caller-registry';
import { normalizeProjectPath } from '../../src/services/project-process';

/** Task 1656 R2: machine-local caller credentials — issue, resolve, rotate, revoke, fail-closed reads. */

function tempRegistry(): { dir: string; path: string } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-callers-'));
    return { dir, path: join(dir, 'callers.json') };
}

describe('caller registry (1656 R2)', () => {
    test('issues an opaque token stored only as a digest (0600) and resolves it to a principal', () => {
        const { dir, path } = tempRegistry();
        try {
            const issued = issueCaller({
                callerId: 'ci-bot',
                scopes: ['mcp:read', 'a2a:send'],
                boundMember: { project: '/p', member: 'm1' },
                registryPath: path,
            });
            expect(issued.token.length).toBeGreaterThanOrEqual(64);
            const disk = readFileSync(path, 'utf8');
            expect(disk).not.toContain(issued.token);
            expect(disk).toContain(issued.record.tokenHash);
            expect(statSync(path).mode & 0o777).toBe(0o600);

            const principal = resolveCallerToken(issued.token, { registryPath: path });
            expect(principal).toEqual({
                callerId: 'ci-bot',
                scopes: ['mcp:read', 'a2a:send'],
                boundMember: { project: '/p', member: 'm1' },
            });
            expect(hasCallerScope(principal as never, 'mcp:read')).toBe(true);
            expect(hasCallerScope(principal as never, 'mcp:write')).toBe(false);
            // Unknown tokens resolve to nothing, never to a partial match.
            expect(resolveCallerToken('deadbeef', { registryPath: path })).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rotation and revocation take effect on the next resolve', () => {
        const { dir, path } = tempRegistry();
        try {
            const issued = issueCaller({ callerId: 'worker-1', scopes: ['worker'], registryPath: path });
            const rotated = rotateCaller('worker-1', path);
            expect(rotated.token).not.toBe(issued.token);
            expect(resolveCallerToken(issued.token, { registryPath: path })).toBeNull();
            expect(resolveCallerToken(rotated.token, { registryPath: path })?.callerId).toBe('worker-1');

            const revoked = revokeCaller('worker-1', path);
            expect(revoked.callerId).toBe('worker-1');
            expect(resolveCallerToken(rotated.token, { registryPath: path })).toBeNull();
            expect(() => revokeCaller('worker-1', path)).toThrow(CallerRegistryError);
            expect(() => rotateCaller('worker-1', path)).toThrow(CallerRegistryError);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('rejects reserved ids, unknown scopes and missing scopes', () => {
        const { dir, path } = tempRegistry();
        try {
            for (const callerId of ['operator', 'anonymous']) {
                expect(() => issueCaller({ callerId, scopes: ['mcp:read'], registryPath: path })).toThrow(/reserved/);
            }
            expect(() => issueCaller({ callerId: 'BAD ID', scopes: ['mcp:read'], registryPath: path })).toThrow(
                /invalid callerId/,
            );
            expect(() => issueCaller({ callerId: 'a', scopes: ['admin'], registryPath: path })).toThrow(
                /unknown scope/,
            );
            expect(() => issueCaller({ callerId: 'a', scopes: [], registryPath: path })).toThrow(/at least one/);
            expect(() =>
                issueCaller({
                    callerId: 'a',
                    scopes: ['mcp:read'],
                    boundMember: { project: ' ', member: 'm' },
                    registryPath: path,
                }),
            ).toThrow(/--project and --member/);
            const dup = issueCaller({ callerId: 'dup', scopes: ['mcp:read'], registryPath: path });
            expect(dup.record.callerId).toBe('dup');
            expect(() => issueCaller({ callerId: 'dup', scopes: ['mcp:read'], registryPath: path })).toThrow(
                /already exists/,
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('expired, malformed and unreadable registries fail closed', () => {
        const { dir, path } = tempRegistry();
        try {
            const issued = issueCaller({
                callerId: 'expiring',
                scopes: ['mcp:read'],
                expiresAt: '2020-01-01T00:00:00.000Z',
                registryPath: path,
            });
            expect(resolveCallerToken(issued.token, { registryPath: path })).toBeNull();
            // A future expiry resolves.
            const doc = JSON.parse(readFileSync(path, 'utf8'));
            doc.callers[0].expiresAt = '2999-01-01T00:00:00.000Z';
            writeFileSync(path, JSON.stringify(doc));
            chmodSync(path, 0o600);
            expect(resolveCallerToken(issued.token, { registryPath: path })?.callerId).toBe('expiring');

            writeFileSync(path, '{not json');
            expect(resolveCallerToken(issued.token, { registryPath: path })).toBeNull();
            writeFileSync(path, JSON.stringify({ schemaVersion: 2, callers: [] }));
            expect(resolveCallerToken(issued.token, { registryPath: path })).toBeNull();
            rmSync(path);
            expect(resolveCallerToken(issued.token, { registryPath: path })).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('legacy operator principal holds every scope and env override selects the file', () => {
        const operator = operatorPrincipal();
        for (const scope of ['mcp:read', 'mcp:write', 'a2a:send', 'worker', 'api'] as const) {
            expect(hasCallerScope(operator, scope)).toBe(true);
        }
        expect(callerRegistryPath({ SPUR_CALLERS_FILE: '/tmp/x/callers.json' })).toBe('/tmp/x/callers.json');
        expect(callerRegistryPath({})).toEndWith('/.config/spur/callers.json');
    });

    test('new callers expire by default after 90 days; rotation preserves expiry (R3)', () => {
        const { dir, path } = tempRegistry();
        try {
            const now = Date.UTC(2027, 0, 1);
            const issued = issueCaller({ callerId: 'default-ttl', scopes: ['mcp:read'], now, registryPath: path });
            expect(issued.record.expiresAt).toBe(new Date(now + 90 * 86_400_000).toISOString());
            const disk = JSON.parse(readFileSync(path, 'utf8')) as { schemaVersion: number };
            expect(disk.schemaVersion).toBe(1);
            expect(resolveCallerToken(issued.token, { registryPath: path, now: now + 89 * 86_400_000 })).not.toBeNull();
            expect(resolveCallerToken(issued.token, { registryPath: path, now: now + 91 * 86_400_000 })).toBeNull();

            // Rotation keeps the record's expiry; an explicit expiry also survives rotation.
            const rotated = rotateCaller('default-ttl', path);
            expect(rotated.record.expiresAt).toBe(issued.record.expiresAt);
            expect(resolveCallerToken(rotated.token, { registryPath: path, now })).not.toBeNull();

            const explicit = issueCaller({
                callerId: 'explicit-ttl',
                scopes: ['mcp:read'],
                expiresAt: new Date(now + 5 * 86_400_000).toISOString(),
                now,
                registryPath: path,
            });
            expect(rotateCaller('explicit-ttl', path).record.expiresAt).toBe(explicit.record.expiresAt);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('v1/v2 registry versions: projects force v2, v1 refuses v2-only fields, unknown versions fail closed', () => {
        const { dir, path } = tempRegistry();
        const projectDir = join(dir, 'project-alpha');
        mkdirSync(projectDir, { recursive: true });
        const projectsFile = join(dir, 'projects.json');
        writeFileSync(
            projectsFile,
            JSON.stringify({
                schema_version: 1,
                projects: [{ name: 'alpha', path: projectDir, host: 'localhost', port: 0, prefix: '/alpha' }],
            }),
        );
        const previous = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        try {
            issueCaller({ callerId: 'plain', scopes: ['mcp:read'], registryPath: path });
            expect(JSON.parse(readFileSync(path, 'utf8')).schemaVersion).toBe(1);

            const limited = issueCaller({
                callerId: 'limited',
                scopes: ['mcp:read'],
                projects: ['alpha'],
                registryPath: path,
            });
            expect(limited.record.projects).toEqual([normalizeProjectPath(projectDir)]);
            const v2Text = readFileSync(path, 'utf8');
            const v2Doc = JSON.parse(v2Text) as { schemaVersion: number; callers: Array<{ callerId: string }> };
            expect(v2Doc.schemaVersion).toBe(2);
            expect(resolveCallerToken(limited.token, { registryPath: path })?.projects).toEqual([
                normalizeProjectPath(projectDir),
            ]);

            // The older parser accepted only schemaVersion 1 and therefore rejects this v2 fixture.
            const legacyV1Parser = (text: string): unknown => {
                const doc = JSON.parse(text) as { schemaVersion?: unknown };
                if (doc.schemaVersion !== 1) throw new Error('unsupported schemaVersion');
                return doc;
            };
            expect(() => legacyV1Parser(v2Text)).toThrow(/unsupported schemaVersion/);

            // Rotation preserves projects; revocation of the last project-limited record returns v1.
            const rotated = rotateCaller('limited', path);
            expect(rotated.record.projects).toEqual(limited.record.projects);
            expect(JSON.parse(readFileSync(path, 'utf8')).schemaVersion).toBe(2);
            revokeCaller('limited', path);
            expect(JSON.parse(readFileSync(path, 'utf8')).schemaVersion).toBe(1);

            // v1 with a v2-only field is refused on mutation and fails closed on resolution.
            const v1WithProjects = JSON.stringify({
                schemaVersion: 1,
                callers: [
                    {
                        callerId: 'smuggled',
                        tokenHash: 'a'.repeat(64),
                        scopes: ['mcp:read'],
                        createdAt: new Date(0).toISOString(),
                        projects: [normalizeProjectPath(projectDir)],
                    },
                ],
            });
            writeFileSync(path, v1WithProjects);
            chmodSync(path, 0o600);
            expect(resolveCallerToken('anything', { registryPath: path })).toBeNull();
            expect(() => issueCaller({ callerId: 'next', scopes: ['mcp:read'], registryPath: path })).toThrow(
                /v2-only field/,
            );

            // Unknown versions and invalid projects lists fail closed.
            writeFileSync(path, JSON.stringify({ schemaVersion: 7, callers: [] }));
            expect(resolveCallerToken('anything', { registryPath: path })).toBeNull();
            expect(() => issueCaller({ callerId: 'next', scopes: ['mcp:read'], registryPath: path })).toThrow(
                /unsupported schemaVersion/,
            );
            writeFileSync(
                path,
                JSON.stringify({
                    schemaVersion: 2,
                    callers: [
                        {
                            callerId: 'empty-projects',
                            tokenHash: 'b'.repeat(64),
                            scopes: ['mcp:read'],
                            projects: [],
                        },
                    ],
                }),
            );
            expect(() => issueCaller({ callerId: 'next', scopes: ['mcp:read'], registryPath: path })).toThrow(
                /invalid projects list/,
            );
        } finally {
            if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', previous);
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('project selectors resolve to canonical registered identities; unknown/ambiguous fail closed (R4)', () => {
        const { dir, path } = tempRegistry();
        const alpha = join(dir, 'alpha');
        const beta = join(dir, 'beta');
        const shadow = join(dir, 'shadow');
        mkdirSync(alpha, { recursive: true });
        mkdirSync(beta, { recursive: true });
        mkdirSync(shadow, { recursive: true });
        const projectsFile = join(dir, 'projects.json');
        writeFileSync(
            projectsFile,
            JSON.stringify({
                schema_version: 1,
                projects: [
                    { name: 'alpha', path: alpha, host: 'localhost', port: 0, prefix: '/alpha' },
                    { name: 'beta', path: beta, host: 'localhost', port: 0, prefix: '/beta' },
                    { name: 'dup', path: shadow, host: 'localhost', port: 0, prefix: '/shadow' },
                    { name: 'other', path: shadow, host: 'localhost', port: 0, prefix: '/dup' },
                ],
            }),
        );
        const previous = getEnvVar('SPUR_PROJECTS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        try {
            const byName = issueCaller({
                callerId: 'n',
                scopes: ['mcp:read'],
                projects: ['alpha'],
                registryPath: path,
            });
            const byPrefix = issueCaller({
                callerId: 'p',
                scopes: ['mcp:read'],
                projects: ['/beta'],
                registryPath: path,
            });
            const byPath = issueCaller({ callerId: 'x', scopes: ['mcp:read'], projects: [alpha], registryPath: path });
            expect(byName.record.projects).toEqual([normalizeProjectPath(alpha)]);
            expect(byPrefix.record.projects).toEqual([normalizeProjectPath(beta)]);
            expect(byPath.record.projects).toEqual([normalizeProjectPath(alpha)]);

            expect(() =>
                issueCaller({ callerId: 'unknown', scopes: ['mcp:read'], projects: ['missing'], registryPath: path }),
            ).toThrow(CallerRegistryError);
            expect(() =>
                issueCaller({ callerId: 'ambiguous', scopes: ['mcp:read'], projects: ['dup'], registryPath: path }),
            ).toThrow(/ambiguous/);
            expect(() =>
                issueCaller({ callerId: 'empty', scopes: ['mcp:read'], projects: [], registryPath: path }),
            ).toThrow(/at least one --project/);

            // Worker member binding stays distinct from a project limit.
            const worker = issueCaller({
                callerId: 'worker',
                scopes: ['worker', 'api'],
                boundMember: { project: alpha, member: 'm1' },
                projects: ['alpha'],
                registryPath: path,
            });
            const principal = resolveCallerToken(worker.token, { registryPath: path });
            expect(principal?.boundMember).toEqual({ project: alpha, member: 'm1' });
            expect(principal?.projects).toEqual([normalizeProjectPath(alpha)]);
            expect(hasCallerScope(principal as never, 'api')).toBe(true);
            expect(hasCallerScope(principal as never, 'mcp:read')).toBe(false);
            expect(() => issueCaller({ callerId: 'peer:x', scopes: ['mcp:read'], registryPath: path })).toThrow(
                /peer: namespace/,
            );
        } finally {
            if (previous === undefined) removeEnvVar('SPUR_PROJECTS_FILE');
            else setEnvVar('SPUR_PROJECTS_FILE', previous);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
