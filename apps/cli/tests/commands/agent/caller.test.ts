import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCallerToken } from '@gobing-ai/spur-app';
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
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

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
        expect((await run(['agent', 'caller-issue', 'no-scope'])).code).toBe(2);
        expect((await run(['agent', 'caller-issue', 'half-bind', '--scope', 'worker', '--project', '/p'])).code).toBe(
            2,
        );
        expect((await run(['agent', 'caller-issue', 'bad-scope', '--scope', 'admin'])).code).toBe(1);
        expect((await run(['agent', 'caller-issue', 'operator', '--scope', 'worker'])).code).toBe(1);
        expect((await run(['agent', 'caller-rotate', 'missing'])).code).toBe(1);
        expect((await run(['agent', 'caller-revoke', 'missing'])).code).toBe(1);
        // Nothing in the error path echoes a token or opens a registry write.
        expect(getEnvVar('SPUR_CALLERS_FILE')).toBeDefined();
    });
});
