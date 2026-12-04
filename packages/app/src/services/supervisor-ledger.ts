import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { type ProcessFingerprint, type ProcessIdentityReader, sameProcess } from './process-identity';
import { isPidAlive } from './project-process';

/** Kind of supervised process tracked in `<project>/.spur/run/supervised.json` or `~/.config/spur/run/supervised.json` (K46 1519/1522). */
export type SupervisedEntryKind = 'project-server' | 'member' | 'gateway';

/** User-level supervisor ledger path for non-project processes such as the gateway (1522 R2). */
export function userGatewayLedgerPath(home: string = homedir()): string {
    return join(home, '.config', 'spur', 'run', 'supervised.json');
}

/** One persisted supervised process entry with spawn + owner fingerprints. */
export interface SupervisedEntry {
    kind: SupervisedEntryKind;
    id: string;
    pid: number;
    startedAt: string;
    ownerPid: number | null;
    ownerStartedAt: string | null;
    startedBy: string;
}

/** Result of classifying a persisted supervisor ledger against live host processes. */
export interface ClassifiedLedger {
    alive: SupervisedEntry[];
    orphaned: SupervisedEntry[];
    prunedCount: number;
}

function isSupervisedEntry(value: unknown): value is SupervisedEntry {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const rec = value as Record<string, unknown>;
    return (
        (rec.kind === 'project-server' || rec.kind === 'member' || rec.kind === 'gateway') &&
        typeof rec.id === 'string' &&
        typeof rec.pid === 'number' &&
        typeof rec.startedAt === 'string' &&
        (rec.ownerPid === null || typeof rec.ownerPid === 'number') &&
        (rec.ownerStartedAt === null || typeof rec.ownerStartedAt === 'string') &&
        typeof rec.startedBy === 'string'
    );
}

/** Read `<project>/.spur/run/supervised.json`; missing → `[]`, corrupt → one warning + `[]`. */
export async function readSupervisorLedger(
    ledgerPath: string,
    warn?: (message: string) => void,
    fs: FileSystem = createNodeFileSystem(),
): Promise<SupervisedEntry[]> {
    if (!(await fs.exists(ledgerPath))) return [];
    try {
        const parsed = JSON.parse(await fs.readFile(ledgerPath)) as unknown;
        if (!Array.isArray(parsed) || !parsed.every(isSupervisedEntry)) {
            warn?.(`supervisor ledger at ${ledgerPath} is malformed; treating as empty`);
            return [];
        }
        return parsed;
    } catch (error) {
        warn?.(
            `supervisor ledger at ${ledgerPath} is unreadable (${error instanceof Error ? error.message : String(error)}); treating as empty`,
        );
        return [];
    }
}

/** Atomically persist the supervisor ledger via temp-file + rename. */
export async function writeSupervisorLedger(
    ledgerPath: string,
    entries: readonly SupervisedEntry[],
    fs: FileSystem = createNodeFileSystem(),
): Promise<void> {
    await fs.ensureDir(dirname(ledgerPath));
    const tmp = `${ledgerPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    try {
        await fs.writeFile(tmp, `${JSON.stringify(entries, null, 2)}\n`);
        await fs.rename(tmp, ledgerPath);
    } catch (error) {
        try {
            if (await fs.exists(tmp)) await fs.deleteFile(tmp);
        } catch {
            /* best-effort temp cleanup */
        }
        throw error;
    }
}

/**
 * Classify persisted entries on startup:
 * - dead-self entries (or PID reused with different `startedAt`) are pruned
 * - `member` with live self and dead owner is orphaned
 * - `project-server` with live self is orphaned if non-null owner is dead, or if
 *   `isRegisteredHolder(id, fingerprint)` returns false
 */
export async function classifySupervisorLedger(
    entries: readonly SupervisedEntry[],
    reader: ProcessIdentityReader,
    isRegisteredHolder?: (id: string, fingerprint: ProcessFingerprint) => Promise<boolean>,
): Promise<ClassifiedLedger> {
    const alive: SupervisedEntry[] = [];
    const orphaned: SupervisedEntry[] = [];
    let prunedCount = 0;

    for (const entry of entries) {
        const liveSelf = await reader.read(entry.pid);
        const selfFp: ProcessFingerprint = { pid: entry.pid, startedAt: entry.startedAt };
        if (!sameProcess(selfFp, liveSelf)) {
            prunedCount += 1;
            continue;
        }

        let isOrphan = false;
        if (entry.ownerPid !== null && entry.ownerStartedAt !== null) {
            const liveOwner = await reader.read(entry.ownerPid);
            if (!sameProcess({ pid: entry.ownerPid, startedAt: entry.ownerStartedAt }, liveOwner)) {
                isOrphan = true;
            }
        }
        if (!isOrphan && entry.kind === 'project-server' && isRegisteredHolder !== undefined) {
            if (!(await isRegisteredHolder(entry.id, selfFp))) {
                isOrphan = true;
            }
        }

        if (isOrphan) orphaned.push(entry);
        else alive.push(entry);
    }

    return { alive, orphaned, prunedCount };
}

/** Target interface for {@link runStopLadder}. */
export interface StopLadderTarget {
    signal(sig: 'SIGTERM' | 'SIGKILL'): void;
    waitExited(timeoutMs: number): Promise<boolean>;
}

/** Result of running the shared SIGTERM → bounded-wait → SIGKILL stop ladder. */
export interface StopLadderResult {
    stopped: boolean;
    signal: 'SIGTERM' | 'SIGKILL' | null;
    error?: string;
}

function isEsrch(error: unknown): boolean {
    return (
        error !== null && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'ESRCH'
    );
}

/**
 * Shared SIGTERM → bounded-wait → SIGKILL ladder (1521 R1).
 * Used by both `SupervisorService.stop` and `projects clean` orphan sweep.
 */
export async function runStopLadder(target: StopLadderTarget, timeoutMs = 3000): Promise<StopLadderResult> {
    try {
        target.signal('SIGTERM');
    } catch (error) {
        if (isEsrch(error)) return { stopped: true, signal: 'SIGTERM' };
        return { stopped: false, signal: null, error: error instanceof Error ? error.message : String(error) };
    }

    if (await target.waitExited(timeoutMs)) {
        return { stopped: true, signal: 'SIGTERM' };
    }

    try {
        target.signal('SIGKILL');
    } catch (error) {
        if (isEsrch(error)) return { stopped: true, signal: 'SIGKILL' };
        return { stopped: false, signal: null, error: error instanceof Error ? error.message : String(error) };
    }

    await target.waitExited(Math.min(500, timeoutMs));
    return { stopped: true, signal: 'SIGKILL' };
}

/** Run {@link runStopLadder} against an OS PID using injectable signal/liveness seams. */
export async function stopPidWithLadder(
    pid: number,
    options: {
        timeoutMs?: number;
        kill?: (pid: number, sig: NodeJS.Signals) => void;
        isAlive?: (pid: number) => boolean;
        sleep?: (ms: number) => Promise<void>;
    } = {},
): Promise<StopLadderResult> {
    const kill = options.kill ?? ((targetPid: number, sig: NodeJS.Signals) => process.kill(targetPid, sig));
    const isAlive = options.isAlive ?? isPidAlive;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    return runStopLadder(
        {
            signal: (sig) => kill(pid, sig),
            waitExited: async (waitMs) => {
                const deadline = Date.now() + waitMs;
                while (isAlive(pid)) {
                    if (Date.now() >= deadline) return false;
                    await sleep(Math.min(50, Math.max(1, deadline - Date.now())));
                }
                return true;
            },
        },
        options.timeoutMs ?? 3000,
    );
}
