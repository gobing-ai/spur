import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { atomicWriteFileSync, isProcessAlive } from './planning/locks';

/**
 * Low-level local-file primitives for app services (task 1656).
 *
 * App/package sources must not import `node:fs` directly (`no-direct-fs-io`): the sanctioned
 * text-oriented FileSystem seam cannot express O_EXCL locks, permission bits or atomic replace of
 * machine-local state files. These helpers live in `packages/domain` beside the planning locks and
 * are the shared primitives the caller registry, task claim and worker claim journals use.
 */

export interface FileLockHandle {
    release(): void;
}

const LOCK_TTL_DEFAULT_MS = 30_000;

/**
 * One non-blocking exclusive-lock attempt (`O_EXCL`). Returns a handle, or `null` when a live
 * holder owns the lock; a stale lock (dead PID or older than `ttlMs`) is broken and retried once.
 */
export function tryAcquireFileLockSync(lockPath: string, ttlMs: number = LOCK_TTL_DEFAULT_MS): FileLockHandle | null {
    mkdirSync(dirname(lockPath), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
        const content = `${process.pid}:${Date.now()}`;
        try {
            const fd = openSync(lockPath, 'wx');
            try {
                writeFileSync(fd, content);
            } finally {
                closeSync(fd);
            }
            let released = false;
            return {
                release: () => {
                    if (released) return;
                    released = true;
                    try {
                        unlinkSync(lockPath);
                    } catch {
                        // Best-effort release; a leaked lock breaks by TTL.
                    }
                },
            };
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
        let raw = '';
        try {
            raw = readFileSync(lockPath, 'utf8');
        } catch {
            raw = '';
        }
        const [pidText, tsText] = raw.split(':');
        const pid = Number(pidText);
        const age = Date.now() - Number(tsText);
        const stale = !Number.isFinite(age) || age > ttlMs || (Number.isInteger(pid) && !isProcessAlive(pid));
        if (!stale) return null;
        try {
            unlinkSync(lockPath);
        } catch {
            // Another process broke it first; the next attempt decides ownership.
        }
    }
    return null;
}

/** Read a UTF-8 text file, or `null` when it does not exist or cannot be read. */
export function readTextFileOrNull(path: string): string | null {
    try {
        return readFileSync(path, 'utf8');
    } catch {
        return null;
    }
}

/** Atomically write a 0600 file (private parent 0700): temp + fsync + rename, then chmod. */
export function writePrivateFileAtomic(path: string, content: string): void {
    atomicWriteFileSync(path, content, 'private');
    try {
        chmodSync(path, 0o600);
        chmodSync(dirname(path), 0o700);
    } catch {
        // Best-effort permissions; the file was created under the process umask.
    }
}
