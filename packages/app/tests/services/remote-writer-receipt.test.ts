import { expect, test } from 'bun:test';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResolvedFleetMember } from '../../src/services/fleet-service';
import { remoteWriterBinding } from '../../src/services/remote-writer-receipt';

test('a stored GTD binding becomes invalid when the peer address or configured Git source changes', async () => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), 'spur-writer-binding-')));
    const git = (...args: string[]) => {
        const result = Bun.spawnSync(['git', ...args], { cwd });
        expect(result.exitCode).toBe(0);
    };
    const peer: ResolvedFleetMember = {
        instanceId: 'pilot-peer',
        executor: '',
        enabled: true,
        writeCapable: false,
        capabilityState: 'unavailable',
        a2a: 'http://minihost.invalid/a2a/members/writer',
        authEnv: 'PILOT_TOKEN',
        gtdGitRemote: 'pilot',
    };
    try {
        git('init', '-q');
        expect(await remoteWriterBinding(cwd, peer)).toBeUndefined();
        git('remote', 'add', 'pilot', join(cwd, 'approved.git'));
        const receiptBinding = await remoteWriterBinding(cwd, peer);
        expect(receiptBinding).toMatch(/^[a-f0-9]{64}$/);
        expect(await remoteWriterBinding(cwd, peer)).toBe(receiptBinding);
        expect(await remoteWriterBinding(cwd, { ...peer, a2a: peer.a2a?.replace('minihost', 'otherhost') })).not.toBe(
            receiptBinding,
        );
        git('remote', 'set-url', 'pilot', join(cwd, 'different.git'));
        expect(await remoteWriterBinding(cwd, peer)).not.toBe(receiptBinding);
    } finally {
        await rm(cwd, { force: true, recursive: true });
    }
});
