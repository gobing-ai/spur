import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    capture,
    listWatches,
    readSnapshot,
    restore,
    settleWatch,
    sha256Of,
    writeAtomic,
} from '../../src/evolution/snapshot';

/**
 * Tier-1 snapshot primitives (feature I623 R5/AC5).
 *
 * Failure modes first — each would make a rollback lie:
 *   - an absent target restored as an empty file instead of unlink
 *   - a capture whose sha256 does not match the bytes it stored
 *   - a watch list that misses an open window (1495 would never settle it)
 */

const p = (...parts: readonly string[]): string => parts.join('/');

function root(): string {
    return mkdtempSync(join(tmpdir(), 'rsi-snapshot-'));
}

const TARGET = p('.spur', 'context', 'learnings.md');

describe('capture and restore (I623 AC5)', () => {
    test('an existing target is captured with its bytes and sha256, then restored byte-identically', () => {
        const dir = root();
        try {
            mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
            writeFileSync(join(dir, TARGET), 'original\n', 'utf-8');
            const captured = capture({ projectRoot: dir, trialId: 't1', proposalId: 'pr1', targetPath: TARGET });
            expect(captured).toMatchObject({ absent: false, sha256: sha256Of('original\n'), targetPath: TARGET });
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('original\n');

            writeAtomic(dir, TARGET, 'candidate\n');
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('candidate\n');

            expect(restore(dir, 't1')).toEqual({ restored: true, targetPath: TARGET });
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('original\n');
            // Idempotent: a second restore leaves the same bytes.
            restore(dir, 't1');
            expect(readFileSync(join(dir, TARGET), 'utf-8')).toBe('original\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('an absent target restores by unlinking, never by writing empty bytes', () => {
        const dir = root();
        try {
            const captured = capture({ projectRoot: dir, trialId: 't2', proposalId: 'pr2', targetPath: TARGET });
            expect(captured).toMatchObject({ absent: true, sha256: null, bytesPath: null });
            writeAtomic(dir, TARGET, 'created by the candidate\n');
            expect(existsSync(join(dir, TARGET))).toBe(true);
            restore(dir, 't2');
            expect(existsSync(join(dir, TARGET))).toBe(false);
            // Second restore on an already-missing file is a no-op, not a throw.
            expect(() => restore(dir, 't2')).not.toThrow();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('restoring an unknown trial is refused rather than silently succeeding', () => {
        const dir = root();
        try {
            expect(() => restore(dir, 'missing')).toThrow(/no snapshot for trial missing/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the snapshot record is readable back with its bytes path resolved', () => {
        const dir = root();
        try {
            mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
            writeFileSync(join(dir, TARGET), 'x\n', 'utf-8');
            capture({ projectRoot: dir, trialId: 't3', proposalId: 'pr3', targetPath: TARGET });
            const record = readSnapshot(dir, 't3');
            expect(record?.bytesPath?.endsWith(join('snapshots', 't3', 'target.bin'))).toBe(true);
            expect(readSnapshot(dir, 'nope')).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('watch records (I623 R5)', () => {
    test('an opened watch is listed newest-first and settles away with its snapshot', () => {
        const dir = root();
        try {
            const base = {
                proposalId: 'pr',
                targetPath: TARGET,
                baselineMetrics: { p50WallClockMs: 1000 },
                windowRuns: 5,
                windowExpiresAt: '2026-12-01T00:00:00.000Z',
            };
            mkdirSync(join(dir, '.spur', 'context'), { recursive: true });
            writeFileSync(join(dir, TARGET), 'x\n', 'utf-8');
            for (const [trialId, promotedAt] of [
                ['a', '2026-11-29T00:00:00.000Z'],
                ['b', '2026-11-29T12:00:00.000Z'],
            ] as const) {
                capture({ projectRoot: dir, trialId, proposalId: 'pr', targetPath: TARGET });
                writeFileSync(
                    join(dir, '.spur', 'evolution', 'snapshots', trialId, 'watch.json'),
                    JSON.stringify({ ...base, trialId, promotedAt }),
                    'utf-8',
                );
            }
            expect(listWatches(dir).map((watch) => watch.trialId)).toEqual(['b', 'a']);
            settleWatch(dir, 'b');
            expect(listWatches(dir).map((watch) => watch.trialId)).toEqual(['a']);
            expect(readSnapshot(dir, 'b')).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('no snapshot root lists as no watches', () => {
        const dir = root();
        try {
            expect(listWatches(dir)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
