import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessIdentity, ProcessIdentityReader } from '../../src/services/process-identity';
import {
    classifySupervisorLedger,
    readSupervisorLedger,
    type SupervisedEntry,
    writeSupervisorLedger,
} from '../../src/services/supervisor-ledger';

function fakeReader(map: Record<number, ProcessIdentity | null>): ProcessIdentityReader {
    return { read: async (pid) => map[pid] ?? null };
}

describe('supervisor-ledger (K46 1519)', () => {
    test('readSupervisorLedger returns [] when missing and warns once on malformed JSON', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'sup-ledger-unit-'));
        const ledgerPath = join(dir, '.spur', 'run', 'supervised.json');
        try {
            expect(await readSupervisorLedger(ledgerPath)).toEqual([]);

            await writeSupervisorLedger(ledgerPath, [
                {
                    kind: 'member',
                    id: 'a1',
                    pid: 100,
                    startedAt: 'Wed Dec  3 10:00:00 2026',
                    ownerPid: 50,
                    ownerStartedAt: 'Wed Dec  3 09:00:00 2026',
                    startedBy: 'supervisor',
                },
            ]);
            const readBack = await readSupervisorLedger(ledgerPath);
            expect(readBack).toHaveLength(1);
            expect(readBack[0]?.id).toBe('a1');

            writeFileSync(ledgerPath, '[{"kind":"invalid"}]', 'utf8');
            const warnings: string[] = [];
            expect(await readSupervisorLedger(ledgerPath, (msg) => warnings.push(msg))).toEqual([]);
            expect(warnings).toHaveLength(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('classifySupervisorLedger separates alive, orphaned, and pruned entries', async () => {
        const entries: SupervisedEntry[] = [
            {
                kind: 'member',
                id: 'alive-member',
                pid: 101,
                startedAt: 'Wed Dec  3 10:00:00 2026',
                ownerPid: 100,
                ownerStartedAt: 'Wed Dec  3 09:00:00 2026',
                startedBy: 'supervisor',
            },
            {
                kind: 'project-server',
                id: 'orphan-server',
                pid: 102,
                startedAt: 'Wed Dec  3 10:01:00 2026',
                ownerPid: null,
                ownerStartedAt: null,
                startedBy: 'projects-start',
            },
            {
                kind: 'member',
                id: 'dead-member',
                pid: 103,
                startedAt: 'Wed Dec  3 10:02:00 2026',
                ownerPid: 100,
                ownerStartedAt: 'Wed Dec  3 09:00:00 2026',
                startedBy: 'supervisor',
            },
        ];
        const reader = fakeReader({
            100: { pid: 100, startedAt: 'Wed Dec  3 09:00:00 2026', executable: 'bun', parentPid: 1 },
            101: { pid: 101, startedAt: 'Wed Dec  3 10:00:00 2026', executable: 'bun', parentPid: 100 },
            102: { pid: 102, startedAt: 'Wed Dec  3 10:01:00 2026', executable: 'bun', parentPid: 1 },
            103: null,
        });
        const classified = await classifySupervisorLedger(entries, reader, async () => false);
        expect(classified.alive.map((e) => e.id)).toEqual(['alive-member']);
        expect(classified.orphaned.map((e) => e.id)).toEqual(['orphan-server']);
        expect(classified.prunedCount).toBe(1);
    });

    test('writeSupervisorLedger cleans up temp file on rename failure and runStopLadder handles SIGKILL ESRCH', async () => {
        const { writeSupervisorLedger, runStopLadder } = await import('../../src/services/supervisor-ledger');
        let deleted = false;
        await expect(
            writeSupervisorLedger('/tmp/ledger.json', [], {
                ensureDir: async () => undefined,
                writeFile: async () => undefined,
                rename: async () => {
                    throw new Error('rename failed');
                },
                exists: async () => true,
                deleteFile: async () => {
                    deleted = true;
                },
            } as unknown as Parameters<typeof writeSupervisorLedger>[2]),
        ).rejects.toThrow('rename failed');
        expect(deleted).toBe(true);

        const esrchResult = await runStopLadder(
            {
                signal: (sig) => {
                    if (sig === 'SIGKILL') {
                        const err = new Error('ESRCH') as Error & { code?: string };
                        err.code = 'ESRCH';
                        throw err;
                    }
                },
                waitExited: async () => false,
            },
            10,
        );
        expect(esrchResult).toEqual({ stopped: true, signal: 'SIGKILL' });

        const { stopPidWithLadder } = await import('../../src/services/supervisor-ledger');
        const deadResult = await stopPidWithLadder(999_999_999, { timeoutMs: 20, isAlive: () => false });
        expect(deadResult).toEqual({ stopped: true, signal: 'SIGTERM' });

        let aliveCalls = 0;
        const sleepResult = await stopPidWithLadder(999_999_999, {
            timeoutMs: 10,
            kill: () => undefined,
            isAlive: () => {
                aliveCalls += 1;
                return aliveCalls <= 2;
            },
        });
        expect(sleepResult.stopped).toBe(true);
    });
});
