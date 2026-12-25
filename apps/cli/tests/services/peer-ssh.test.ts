import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRemoteInviteCommand, classifySshInvite, fetchInviteOverSsh } from '../../src/services/peer-ssh';

const REMOTE_SPUR = 'env PATH="$PATH:$HOME/.bun/bin" spur';

/** G93 1708 R1/R2: fixed SSH invite argv and bounded failure classification. */

describe('peer SSH invite helper (1708 R1/R2)', () => {
    test('builds the fixed remote invite command and rejects option-bearing scopes', () => {
        expect(buildRemoteInviteCommand()).toBe(`${REMOTE_SPUR} projects pair --invite --json`);
        expect(buildRemoteInviteCommand(['a2a:send', 'mcp:read'])).toBe(
            `${REMOTE_SPUR} projects pair --invite --json --scope a2a:send --scope mcp:read`,
        );
        expect(() => buildRemoteInviteCommand(['mcp:read --json'])).toThrow(/invalid peer scope/);
        expect(() => buildRemoteInviteCommand(['-oProxyCommand=x'])).toThrow(/invalid peer scope/);
    });

    test('finds a Bun-installed spur that the non-interactive SSH PATH omits', () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-peer-home-'));
        try {
            const bin = join(home, '.bun', 'bin');
            mkdirSync(bin, { recursive: true });
            writeFileSync(join(bin, 'spur'), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
            const env = { HOME: home, PATH: '/usr/bin:/bin' };
            const found = Bun.spawnSync(['/bin/sh', '-c', buildRemoteInviteCommand()], { env });
            expect(found.stdout.toString().trim()).toBe('projects pair --invite --json');

            rmSync(join(bin, 'spur'));
            const absent = Bun.spawnSync(['/bin/sh', '-c', buildRemoteInviteCommand()], { env });
            const result = classifySshInvite('peer.example', {
                exitCode: absent.exitCode,
                stdout: absent.stdout.toString(),
                stderr: absent.stderr.toString(),
            });
            expect(result).toMatchObject({ ok: false, kind: 'missing-spur' });
        } finally {
            rmSync(home, { recursive: true, force: true });
        }
    });

    test('classifies success and each distinct failure kind', () => {
        const ok = classifySshInvite('peer.example', {
            exitCode: 0,
            stdout: JSON.stringify({
                ok: true,
                invite: { code: 'ABC-SECRET', scopes: ['mcp:read'], expiresAt: '2026-12-24T01:00:00.000Z' },
            }),
            stderr: '',
        });
        expect(ok).toEqual({
            ok: true,
            code: 'ABC-SECRET',
            scopes: ['mcp:read'],
            expiresAt: '2026-12-24T01:00:00.000Z',
        });

        const ssh = classifySshInvite('peer.example', {
            exitCode: 255,
            stdout: '',
            stderr: 'ssh: connect to host peer.example port 22: Connection refused',
        });
        expect(ssh.ok).toBe(false);
        if (!ssh.ok) {
            expect(ssh.kind).toBe('ssh');
            expect(ssh.message).toMatch(/^SSH to peer\.example failed/);
            expect(ssh.message).toContain('--code <code>');
        }

        const missing = classifySshInvite('peer.example', {
            exitCode: 127,
            stdout: '',
            stderr: 'sh: 1: spur: not found',
        });
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
            expect(missing.kind).toBe('missing-spur');
            expect(missing.message).toMatch(/^Spur is missing or not on PATH/);
            expect(missing.message).toContain('--code <code>');
        }

        const incompatible = classifySshInvite('peer.example', {
            exitCode: 1,
            stdout: '',
            stderr: "error: unknown option '--invite'",
        });
        expect(incompatible.ok).toBe(false);
        if (!incompatible.ok) {
            expect(incompatible.kind).toBe('incompatible-spur');
            expect(incompatible.message).toContain('--code <code>');
        }

        const stopped = classifySshInvite('peer.example', {
            exitCode: 1,
            stdout: JSON.stringify({
                ok: false,
                error: 'Local gateway is not running on localhost:3000; start it with `spur self serve --gateway`',
            }),
            stderr: '',
        });
        expect(stopped.ok).toBe(false);
        if (!stopped.ok) {
            expect(stopped.kind).toBe('stopped-gateway');
            expect(stopped.message).toMatch(/^The Spur gateway is not running/);
            expect(stopped.message).toContain('spur self serve --gateway');
            expect(stopped.message).toContain('--code <code>');
        }

        const timeout = classifySshInvite('peer.example', {
            exitCode: null,
            outcome: 'timeout',
            stdout: '',
            stderr: '',
        });
        expect(timeout.ok).toBe(false);
        if (!timeout.ok) expect(timeout.kind).toBe('ssh');

        const badJson = classifySshInvite('peer.example', { exitCode: 0, stdout: 'conversation noise', stderr: '' });
        expect(badJson.ok).toBe(false);
        if (!badJson.ok) expect(badJson.kind).toBe('incompatible-spur');
    });

    test('spawns ssh with the validated host and fixed command as argv and bounds failures', async () => {
        const calls: Array<{ command: string; args?: string[] }> = [];
        const result = await fetchInviteOverSsh({
            host: '127.0.0.1',
            scopes: ['mcp:read'],
            executor: {
                run: async (options: { command: string; args?: string[] }) => {
                    calls.push({ command: options.command, args: options.args });
                    return {
                        command: options.command,
                        args: options.args ?? [],
                        exitCode: 0,
                        stdout: JSON.stringify({ ok: true, invite: { code: 'FP-SECRET' } }),
                        stderr: '',
                        durationMs: 1,
                    };
                },
            } as never,
        });
        expect(result).toEqual({ ok: true, code: 'FP-SECRET' });
        expect(calls).toEqual([
            { command: 'ssh', args: ['127.0.0.1', `${REMOTE_SPUR} projects pair --invite --json --scope mcp:read`] },
        ]);

        const spawnFailure = await fetchInviteOverSsh({
            host: 'peer.example',
            executor: {
                run: async () => {
                    throw new Error('ssh: command not found on this machine');
                },
            } as never,
        });
        expect(spawnFailure.ok).toBe(false);
        if (!spawnFailure.ok) {
            expect(spawnFailure.kind).toBe('ssh');
            expect(spawnFailure.message).toContain('--code <code>');
        }
    });
});
