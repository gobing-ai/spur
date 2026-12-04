import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createPsProcessIdentityReader } from '../../src/services/process-identity';
import { isPidAlive } from '../../src/services/project-process';
import { ProjectRegistry } from '../../src/services/project-registry';
import { readSupervisorLedger, writeSupervisorLedger } from '../../src/services/supervisor-ledger';

function spawnDetachedSleeper(): number {
    const res = spawnSync(
        'sh',
        [
            '-c',
            `${JSON.stringify(process.execPath)} -e "setInterval(() => {}, 1000)" </dev/null >/dev/null 2>&1 & echo $!`,
        ],
        { encoding: 'utf8' },
    );
    const pid = Number(res.stdout.trim());
    if (!Number.isInteger(pid) || pid <= 0) {
        throw new Error(`failed to spawn sleeper: ${res.stderr}`);
    }
    return pid;
}

describe('supervisor orphans sweep (1521 heavy)', () => {
    test('SIGKILLing throwaway owners causes refreshProjects() to sweep real project-server + member orphans while sparing pid reuse', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-heavy-orphans-'));
        const projectsFile = join(root, 'projects.json');
        const projectDir = join(root, 'proj');
        const ledgerPath = join(projectDir, '.spur', 'run', 'supervised.json');
        const spawnedPids: number[] = [];
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);

        try {
            const reader = createPsProcessIdentityReader();
            const owner1 = spawnDetachedSleeper();
            const owner2 = spawnDetachedSleeper();
            const serverChild = spawnDetachedSleeper();
            const memberChild = spawnDetachedSleeper();
            const reusedProcess = spawnDetachedSleeper();
            spawnedPids.push(owner1, owner2, serverChild, memberChild, reusedProcess);

            const [o1Fp, o2Fp, srvFp, memFp] = await Promise.all([
                reader.read(owner1),
                reader.read(owner2),
                reader.read(serverChild),
                reader.read(memberChild),
            ]);
            if (!o1Fp || !o2Fp || !srvFp || !memFp) {
                throw new Error('expected process fingerprints for spawned fixtures');
            }

            const registry = new ProjectRegistry(projectsFile);
            await registry.upsert({ name: 'HeavyProj', path: projectDir, port: 0 });
            await writeSupervisorLedger(ledgerPath, [
                {
                    kind: 'project-server',
                    id: projectDir,
                    pid: serverChild,
                    startedAt: srvFp.startedAt,
                    ownerPid: owner1,
                    ownerStartedAt: o1Fp.startedAt,
                    startedBy: 'gateway',
                },
                {
                    kind: 'member',
                    id: 'heavy-member',
                    pid: memberChild,
                    startedAt: memFp.startedAt,
                    ownerPid: owner2,
                    ownerStartedAt: o2Fp.startedAt,
                    startedBy: 'supervisor',
                },
                {
                    kind: 'member',
                    id: 'reused-pid-entry',
                    pid: reusedProcess,
                    startedAt: 'Thu Jan  1 00:00:00 1970',
                    ownerPid: owner2,
                    ownerStartedAt: o2Fp.startedAt,
                    startedBy: 'supervisor',
                },
            ]);

            // SIGKILL both throwaway owners; children remain alive as orphans.
            process.kill(owner1, 'SIGKILL');
            process.kill(owner2, 'SIGKILL');
            await new Promise((r) => setTimeout(r, 150));

            const result = await registry.refreshProjects({ killTimeoutMs: 1000 });
            expect(result.terminatedProcesses.map((t) => t.pid).sort()).toEqual([serverChild, memberChild].sort());
            expect(isPidAlive(serverChild)).toBe(false);
            expect(isPidAlive(memberChild)).toBe(false);
            // Reused PID negative case must NOT be signalled.
            expect(isPidAlive(reusedProcess)).toBe(true);
            expect(await readSupervisorLedger(ledgerPath)).toEqual([]);
        } finally {
            for (const pid of spawnedPids) {
                try {
                    process.kill(pid, 'SIGKILL');
                } catch {
                    /* already dead */
                }
            }
            removeEnvVar('SPUR_PROJECTS_FILE');
            rmSync(root, { recursive: true, force: true });
        }
    }, 30_000);
});
