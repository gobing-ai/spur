import { createHash } from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Tier-1 promotion snapshots and Canary Watch records (feature I623 R5).
 *
 * A Tier-1 promotion rewrites a live local-override file. Before the write, the prior bytes are
 * captured so the Canary Watch (1495) can undo a regression without guessing what was there: a
 * promoted file that did not exist before must be *unlinked* on restore, not emptied, so the
 * snapshot stores an `absent` sentinel rather than zero bytes.
 *
 * Everything lives under `.spur/evolution/` (gitignored). `restore` is idempotent: replaying it
 * after a partial rollback leaves the same state.
 */

/** Where snapshots and watch records live, relative to the project root. */
export const EVOLUTION_STATE_DIR = '.spur/evolution';

/** One trial's captured bytes for one target. */
export interface SnapshotRecord {
    trialId: string;
    proposalId: string;
    /** Repo-relative target path (POSIX separators). */
    targetPath: string;
    /** True when the target did not exist before the promotion. */
    absent: boolean;
    /** sha256 of the captured bytes; null for an absent target. */
    sha256: string | null;
}

/** The Canary Watch record a promotion opens (settled by 1495). */
export interface WatchRecord {
    proposalId: string;
    trialId: string;
    targetPath: string;
    /** Baseline metric set the promotion must not regress against. */
    baselineMetrics: Record<string, number | null>;
    windowRuns: number;
    windowExpiresAt: string;
    promotedAt: string;
}

/** Inputs for {@link capture}. */
export interface CaptureInput {
    projectRoot: string;
    trialId: string;
    proposalId: string;
    targetPath: string;
}

/** Result of a capture: the record plus where the bytes were stored. */
export interface CaptureResult extends SnapshotRecord {
    /** Absolute path of the captured bytes file, or null for the `absent` sentinel. */
    bytesPath: string | null;
}

function snapshotDir(projectRoot: string, trialId: string): string {
    return join(projectRoot, EVOLUTION_STATE_DIR, 'snapshots', trialId);
}

/** sha256 of some bytes, as stored in the record and used by the live-change guard. */
export function sha256Of(bytes: string): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Capture a target's prior bytes before a promotion overwrites or creates it.
 *
 * An absent target records `absent: true` and writes no bytes file, so `restore` knows to unlink
 * rather than truncate.
 */
export function capture(input: CaptureInput): CaptureResult {
    const absolute = join(input.projectRoot, input.targetPath);
    const dir = snapshotDir(input.projectRoot, input.trialId);
    mkdirSync(dir, { recursive: true });
    const record: CaptureResult = {
        trialId: input.trialId,
        proposalId: input.proposalId,
        targetPath: input.targetPath,
        absent: !existsSync(absolute),
        sha256: null,
        bytesPath: null,
    };
    if (!record.absent) {
        const bytes = readFileSync(absolute, 'utf-8');
        const bytesPath = join(dir, 'target.bin');
        writeFileSync(bytesPath, bytes, 'utf-8');
        record.sha256 = sha256Of(bytes);
        record.bytesPath = bytesPath;
    }
    writeFileSync(join(dir, 'snapshot.json'), `${JSON.stringify(record, null, 4)}\n`, 'utf-8');
    return record;
}

/** Read a captured record, or null when the trial has none. */
export function readSnapshot(projectRoot: string, trialId: string): CaptureResult | null {
    const path = join(snapshotDir(projectRoot, trialId), 'snapshot.json');
    if (!existsSync(path)) return null;
    const record = JSON.parse(readFileSync(path, 'utf-8')) as SnapshotRecord;
    return {
        ...record,
        bytesPath: record.absent ? null : join(snapshotDir(projectRoot, trialId), 'target.bin'),
    };
}

/**
 * Restore a captured target. Idempotent: an `absent` snapshot unlinks the live file (ignoring an
 * already-missing one) and a captured snapshot rewrites the original bytes atomically.
 */
export function restore(projectRoot: string, trialId: string): { restored: boolean; targetPath: string } {
    const record = readSnapshot(projectRoot, trialId);
    if (record === null) throw new Error(`no snapshot for trial ${trialId}`);
    const absolute = join(projectRoot, record.targetPath);
    if (record.absent) {
        if (existsSync(absolute)) unlinkSync(absolute);
        return { restored: true, targetPath: record.targetPath };
    }
    if (record.bytesPath === null) throw new Error(`snapshot ${trialId} has no captured bytes`);
    const bytes = readFileSync(record.bytesPath, 'utf-8');
    mkdirSync(dirname(absolute), { recursive: true });
    const temp = `${absolute}.rsi-restore-${process.pid}`;
    writeFileSync(temp, bytes, 'utf-8');
    renameSync(temp, absolute);
    return { restored: true, targetPath: record.targetPath };
}

/** Open a Canary Watch record beside the snapshot. */
export function openWatch(projectRoot: string, trialId: string, watch: WatchRecord): string {
    const dir = snapshotDir(projectRoot, trialId);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'watch.json');
    writeFileSync(path, `${JSON.stringify(watch, null, 4)}\n`, 'utf-8');
    return path;
}

/** Every open watch record, newest promotion first. */
export function listWatches(projectRoot: string): WatchRecord[] {
    const root = join(projectRoot, EVOLUTION_STATE_DIR, 'snapshots');
    if (!existsSync(root)) return [];
    const watches: WatchRecord[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const path = join(root, entry.name, 'watch.json');
        if (!existsSync(path)) continue;
        watches.push(JSON.parse(readFileSync(path, 'utf-8')) as WatchRecord);
    }
    return watches.sort((a, b) => (a.promotedAt < b.promotedAt ? 1 : a.promotedAt > b.promotedAt ? -1 : 0));
}

/** Close a watch and drop the trial's snapshot directory (settlement, 1495). */
export function settleWatch(projectRoot: string, trialId: string): void {
    rmSync(snapshotDir(projectRoot, trialId), { recursive: true, force: true });
}

/** Write a target atomically (temp file + rename) — a partial write must never be observable. */
export function writeAtomic(projectRoot: string, targetPath: string, bytes: string): void {
    const absolute = join(projectRoot, targetPath);
    mkdirSync(dirname(absolute), { recursive: true });
    const temp = `${absolute}.rsi-write-${process.pid}`;
    writeFileSync(temp, bytes, 'utf-8');
    renameSync(temp, absolute);
}

/** Read a target's bytes, or null when it does not exist (the seam's `exists`+`readFile` in one). */
export function readTargetBytes(absolutePath: string): string | null {
    return existsSync(absolutePath) ? readFileSync(absolutePath, 'utf-8') : null;
}

/** sha256 of a target's current bytes, or null when it does not exist. */
export function liveSha256(absolutePath: string): string | null {
    const bytes = readTargetBytes(absolutePath);
    return bytes === null ? null : sha256Of(bytes);
}

/** Write a JSON document (receipts, records) with a trailing newline, creating parents. */
export function writeJsonFile(absolutePath: string, body: unknown): void {
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, `${JSON.stringify(body, null, 4)}\n`, 'utf-8');
}

/** Read a JSON document, or null when the file is absent or unparseable (a marker, not a fact). */
export function readJsonFile<T>(absolutePath: string): T | null {
    const bytes = readTargetBytes(absolutePath);
    if (bytes === null) return null;
    try {
        return JSON.parse(bytes) as T;
    } catch {
        return null;
    }
}
