import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
        for (const scope of ['mcp:read', 'mcp:write', 'a2a:send', 'worker'] as const) {
            expect(hasCallerScope(operator, scope)).toBe(true);
        }
        expect(callerRegistryPath({ SPUR_CALLERS_FILE: '/tmp/x/callers.json' })).toBe('/tmp/x/callers.json');
        expect(callerRegistryPath({})).toEndWith('/.config/spur/callers.json');
    });
});
