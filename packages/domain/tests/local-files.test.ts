import { describe, expect, test } from 'bun:test';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    createPrivateRegularFileExclusive,
    createPrivateTempDirectorySync,
    readTextFileOrNull,
    removePathSync,
    tryAcquireFileLockSync,
    writePrivateFileAtomic,
} from '../src/local-files';

/** Task 1656: shared local-file primitives (O_EXCL lock, 0600 atomic write, tolerant text read). */

function tempDir(): string {
    return mkdtempSync(join(tmpdir(), 'spur-local-files-'));
}

describe('local-files primitives (1656)', () => {
    test('tryAcquireFileLockSync grants one owner, refuses a live rival and breaks a stale lock', () => {
        const dir = tempDir();
        try {
            const lock = join(dir, 'x.lock');
            const first = tryAcquireFileLockSync(lock);
            expect(first).not.toBeNull();
            expect(tryAcquireFileLockSync(lock)).toBeNull();
            first?.release();

            // Stale lock (dead/absent pid + old timestamp) is broken and re-acquired.
            writeFileSync(lock, `999999:${Date.now() - 60_000}`);
            const second = tryAcquireFileLockSync(lock, 1_000);
            expect(second).not.toBeNull();
            second?.release();
            expect(tryAcquireFileLockSync(lock)).not.toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('writePrivateFileAtomic writes 0600 in a 0700 dir and reads back; absent files read as null', () => {
        const dir = tempDir();
        try {
            const path = join(dir, 'nested', 'state.json');
            expect(readTextFileOrNull(path)).toBeNull();
            writePrivateFileAtomic(path, '{"a":1}\n');
            expect(readTextFileOrNull(path)).toBe('{"a":1}\n');
            expect(statSync(path).mode & 0o777).toBe(0o600);
            expect(statSync(join(dir, 'nested')).mode & 0o777).toBe(0o700);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('private temp directory primitives (1707)', () => {
    test('createPrivateTempDirectorySync creates a 0700 directory and removePathSync removes its tree', () => {
        const dir = createPrivateTempDirectorySync('spur-local-files-tmp-');
        try {
            expect(statSync(dir).mode & 0o777).toBe(0o700);
            writeFileSync(join(dir, 'key.pem'), 'secret', { mode: 0o600 });
        } finally {
            removePathSync(dir);
        }
        expect(existsSync(dir)).toBe(false);
        // Absent paths are a no-op.
        removePathSync(join(dir, 'missing'));
    });
});

describe('local-files failure paths', () => {
    function withDir(body: (dir: string) => void): void {
        const dir = tempDir();
        try {
            body(dir);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }

    test('an unreadable lock counts as stale; one that cannot be removed is refused, not granted', () => {
        withDir((dir) => {
            const dangling = join(dir, 'dangling.lock');
            symlinkSync(join(dir, 'missing-target'), dangling);
            expect(tryAcquireFileLockSync(dangling)).not.toBeNull();

            const blocked = join(dir, 'blocked.lock');
            mkdirSync(join(blocked, 'child'), { recursive: true });
            expect(tryAcquireFileLockSync(blocked)).toBeNull();
        });
    });

    test('release tolerates a lock file that is already gone', () => {
        withDir((dir) => {
            const path = join(dir, 'x.lock');
            const lock = tryAcquireFileLockSync(path);
            rmSync(path);
            expect(() => lock?.release()).not.toThrow();
        });
    });

    test('exclusive create never replaces the winner and leaves no temp file', () => {
        withDir((dir) => {
            const path = join(dir, 'token');
            expect(createPrivateRegularFileExclusive(path, 'first')).toBe('created');
            expect(createPrivateRegularFileExclusive(path, 'second')).toBe('exists');
            expect(readFileSync(path, 'utf8')).toBe('first');
            expect(readdirSync(dir)).toEqual(['token']);
        });
    });
});
