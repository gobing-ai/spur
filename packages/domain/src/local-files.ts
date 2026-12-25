import {
    chmodSync,
    closeSync,
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readFileSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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

/** Outcome of validating one machine-local private regular file. */
export type PrivateRegularFileRead =
    | { kind: 'ok'; text: string }
    | { kind: 'absent' }
    | { kind: 'insecure' }
    | { kind: 'unreadable' };

/**
 * Read a user-only (no group/other bits) private regular file. Missing paths report `absent`;
 * symlinks, directories, group/other permissions, a foreign owner or an unreadable file fail closed.
 * Windows has no POSIX mode bits — libuv reports synthetic 0666/0444 modes — so the group/other
 * check applies only where the OS enforces it.
 */
export function readPrivateRegularFile(
    path: string,
    platform: NodeJS.Platform = process.platform,
): PrivateRegularFileRead {
    let stat: ReturnType<typeof lstatSync>;
    try {
        stat = lstatSync(path);
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'absent' } : { kind: 'insecure' };
    }
    if (!stat.isFile()) return { kind: 'insecure' };
    if (platform !== 'win32' && ((stat.mode & 0o077) !== 0 || (stat.mode & 0o400) === 0)) return { kind: 'insecure' };
    const getuid = (process as { getuid?: () => number }).getuid;
    if (typeof getuid === 'function' && stat.uid !== getuid.call(process)) return { kind: 'insecure' };
    try {
        return { kind: 'ok', text: readFileSync(path, 'utf8') };
    } catch {
        return { kind: 'unreadable' };
    }
}

/**
 * Exclusively create a private 0600 regular file: write a 0600 temp file then hard-link it into
 * place, so a concurrent creator either wins (`created`) or observes the winner (`exists`) and no
 * half-written token is ever visible at `path`.
 */
export function createPrivateRegularFileExclusive(path: string, content: string): 'created' | 'exists' {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' });
    try {
        linkSync(tmp, path);
        return 'created';
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
        throw error;
    } finally {
        try {
            unlinkSync(tmp);
        } catch {
            // Best-effort temp cleanup; the final path never holds partial content.
        }
    }
}

/** Create a 0700 temp directory (G93 1707: private staging for generated TLS key material). */
export function createPrivateTempDirectorySync(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    chmodSync(dir, 0o700);
    return dir;
}

/** Remove a temp directory tree (best-effort, recursive); absent paths are a no-op. */
export function removePathSync(path: string): void {
    rmSync(path, { recursive: true, force: true });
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
