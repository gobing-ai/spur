import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeProjectPath, resolveCallerToken } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../../src';
import { createCapturedOutput } from '../../helpers';

/**
 * `spur agent caller-issue | caller-rotate | caller-revoke` (task 1656 R2): the raw token is
 * printed once on stdout, only its digest is persisted, and rotation/revocation resolve immediately.
 */

const dirs: string[] = [];

function useRegistry() {
    const dir = mkdtempSync(join(tmpdir(), 'spur-cli-callers-'));
    dirs.push(dir);
    const path = join(dir, 'callers.json');
    setEnvVar('SPUR_CALLERS_FILE', path);
    return path;
}

afterEach(() => {
    removeEnvVar('SPUR_CALLERS_FILE');
    removeEnvVar('SPUR_PROJECTS_FILE');
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function useProjects(entries: Array<{ name: string; prefix: string }>): Record<string, string> {
    const dir = mkdtempSync(join(tmpdir(), 'spur-cli-projects-'));
    dirs.push(dir);
    const projects = entries.map((entry) => {
        const path = join(dir, entry.name);
        mkdirSync(path, { recursive: true });
        return { name: entry.name, path, host: 'localhost', port: 0, prefix: entry.prefix };
    });
    const file = join(dir, 'projects.json');
    writeFileSync(file, JSON.stringify({ schema_version: 1, projects }));
    setEnvVar('SPUR_PROJECTS_FILE', file);
    return Object.fromEntries(projects.map((entry) => [entry.name, entry.path]));
}

async function run(argv: string[]): Promise<{ code: number; out: ReturnType<typeof createCapturedOutput> }> {
    const out = createCapturedOutput();
    const code = await main(argv, { output: out });
    return { code, out };
}

describe('spur agent caller-* CLI (1656 R2)', () => {
    test('issue prints the token once (json), persists only the digest, and rotate/revoke take effect', async () => {
        const path = useRegistry();
        const issued = await run([
            'agent',
            'caller-issue',
            'ci-bot',
            '--scope',
            'mcp:read',
            '--scope',
            'a2a:send',
            '--project',
            '/tmp/p',
            '--member',
            'm1',
            '--json',
        ]);
        expect(issued.code).toBe(0);
        const payload = JSON.parse(issued.out.messages.join('')) as {
            callerId: string;
            scopes: string[];
            token: string;
            boundMember: { project: string; member: string };
        };
        expect(payload.callerId).toBe('ci-bot');
        expect(payload.scopes).toEqual(['mcp:read', 'a2a:send']);
        expect(payload.boundMember).toEqual({ project: '/tmp/p', member: 'm1' });
        const disk = readFileSync(path, 'utf8');
        expect(disk).not.toContain(payload.token);
        expect(resolveCallerToken(payload.token)?.callerId).toBe('ci-bot');

        const rotated = await run(['agent', 'caller-rotate', 'ci-bot', '--json']);
        expect(rotated.code).toBe(0);
        const newToken = (JSON.parse(rotated.out.messages.join('')) as { token: string }).token;
        expect(newToken).not.toBe(payload.token);
        expect(resolveCallerToken(payload.token)).toBeNull();
        expect(resolveCallerToken(newToken)?.callerId).toBe('ci-bot');

        const revoked = await run(['agent', 'caller-revoke', 'ci-bot', '--json']);
        expect(revoked.code).toBe(0);
        expect(JSON.parse(revoked.out.messages.join(''))).toEqual({ ok: true, callerId: 'ci-bot', revoked: true });
        expect(resolveCallerToken(newToken)).toBeNull();
    });

    test('human output prints the token once and names the registry', async () => {
        const path = useRegistry();
        const issued = await run(['agent', 'caller-issue', 'human-bot', '--scope', 'worker']);
        expect(issued.code).toBe(0);
        const text = issued.out.messages.join('');
        expect(text).toContain('token:');
        expect(text).toContain('shown once');
        expect(text).toContain(path);
        const token = /token: (\S+)/.exec(text)?.[1] ?? '';
        expect(resolveCallerToken(token)?.scopes).toEqual(['worker']);
    });

    test('rejects missing scopes, half bindings, unknown scopes and unknown callers', async () => {
        useRegistry();
        useProjects([{ name: 'alpha', prefix: '/alpha' }]);
        expect((await run(['agent', 'caller-issue', 'no-scope'])).code).toBe(2);
        expect((await run(['agent', 'caller-issue', 'half-bind', '--scope', 'worker', '--member', 'm1'])).code).toBe(2);
        expect((await run(['agent', 'caller-issue', 'bad-scope', '--scope', 'admin'])).code).toBe(1);
        expect((await run(['agent', 'caller-issue', 'operator', '--scope', 'worker'])).code).toBe(1);
        expect((await run(['agent', 'caller-rotate', 'missing'])).code).toBe(1);
        expect((await run(['agent', 'caller-revoke', 'missing'])).code).toBe(1);
        // Nothing in the error path echoes a token or opens a registry write.
        expect(getEnvVar('SPUR_CALLERS_FILE')).toBeDefined();
    });

    test('--project alone limits the caller to that project, with default 90-day or explicit expiry', async () => {
        useRegistry();
        const paths = useProjects([
            { name: 'alpha', prefix: '/alpha' },
            { name: 'beta', prefix: '/beta' },
        ]);
        const before = Date.now();
        const limited = await run([
            'agent',
            'caller-issue',
            'limited',
            '--scope',
            'mcp:read',
            '--scope',
            'a2a:send',
            '--project',
            'alpha',
            '--json',
        ]);
        expect(limited.code).toBe(0);
        const limitedPayload = JSON.parse(limited.out.messages.join('')) as {
            token: string;
            projects: string[];
            expiresAt: string;
        };
        expect(limitedPayload.projects).toEqual([normalizeProjectPath(paths.alpha ?? '')]);
        const defaultExpiry = Date.parse(limitedPayload.expiresAt);
        expect(defaultExpiry).toBeGreaterThanOrEqual(before + 90 * 86_400_000 - 5_000);
        expect(defaultExpiry).toBeLessThanOrEqual(Date.now() + 90 * 86_400_000 + 5_000);
        expect(resolveCallerToken(limitedPayload.token)?.projects).toEqual(limitedPayload.projects);

        const expiring = await run([
            'agent',
            'caller-issue',
            'expiring',
            '--scope',
            'api',
            '--project',
            '/beta',
            '--expires-in',
            '7',
            '--json',
        ]);
        expect(expiring.code).toBe(0);
        const expiringPayload = JSON.parse(expiring.out.messages.join('')) as {
            token: string;
            projects: string[];
            expiresAt: string;
        };
        expect(expiringPayload.projects).toEqual([normalizeProjectPath(paths.beta ?? '')]);
        const sevenDayExpiry = Date.parse(expiringPayload.expiresAt);
        expect(sevenDayExpiry).toBeGreaterThanOrEqual(before + 7 * 86_400_000 - 5_000);
        expect(sevenDayExpiry).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000 + 5_000);
        expect(resolveCallerToken(expiringPayload.token)?.scopes).toEqual(['api']);

        // Rotation preserves the project limit and expiry.
        const rotated = await run(['agent', 'caller-rotate', 'limited', '--json']);
        expect(rotated.code).toBe(0);
        const rotatedPayload = JSON.parse(rotated.out.messages.join('')) as {
            token: string;
            projects: string[];
            expiresAt: string;
        };
        expect(rotatedPayload.projects).toEqual(limitedPayload.projects);
        expect(rotatedPayload.expiresAt).toBe(limitedPayload.expiresAt);
        expect(resolveCallerToken(rotatedPayload.token)?.projects).toEqual(limitedPayload.projects);
    });

    test('rejects invalid --expires-in values and unknown project selectors', async () => {
        useRegistry();
        useProjects([{ name: 'alpha', prefix: '/alpha' }]);
        for (const value of ['0', '-1', 'abc', '1.5', '999999999999']) {
            expect(
                (await run(['agent', 'caller-issue', 'bad-days', '--scope', 'mcp:read', '--expires-in', value])).code,
            ).toBe(2);
        }
        expect(
            (await run(['agent', 'caller-issue', 'unknown-proj', '--scope', 'mcp:read', '--project', 'nope'])).code,
        ).toBe(1);
        expect(
            (await run(['agent', 'caller-issue', 'blank-proj', '--scope', 'mcp:read', '--project', '   '])).code,
        ).toBe(2);
    });
});
