/**
 * Task 0797 / ADR-111: safely flip one existing executor's `disabled` flag.
 * Narrower than config loading by design — the updater mutates ONLY the existing
 * `agent.executors[<name>]` entry by replacing that one value in the file text (all other
 * bytes and file mode survive), never serializes merged config,
 * never creates paths or overrides. Since 0891 it spans both layers: a `global`
 * write targets the layer that actually declares the executor (project fragment
 * wins); project writes stay project-scoped.
 */

import { chmod, lstat, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
    type Document,
    isAlias,
    isMap,
    isNode,
    isScalar,
    isSeq,
    parseDocument,
    stringify,
    type YAMLMap,
    type YAMLSeq,
} from 'yaml';
import { invalidateSpurConfig, resolveConfigLayers } from './config-layers';
import { isRfc3339Timestamp } from './rfc3339';

/** Stable rejection codes for {@link ExecutorUpdateError}; callers branch on these, never on prose. */
export type ExecutorUpdateErrorCode = 'INVALID_CONFIG' | 'CONFIG_CONFLICT' | 'CONFIG_WRITE_FAILED';

/** Rejection reasons carry a stable code so callers can branch without parsing prose. */
export class ExecutorUpdateError extends Error {
    constructor(
        readonly code: ExecutorUpdateErrorCode,
        message: string,
    ) {
        super(message);
        this.name = 'ExecutorUpdateError';
    }
}

/** Result of {@link setExecutorAvailability} — `updated`, or a structured no-op with the reason. */
export type SetExecutorAvailabilityResult =
    | { status: 'updated' }
    | { status: 'unchanged'; reason: 'already-set' | 'missing-file' | 'missing-executors' | 'missing-executor' };

/** Config layer an availability write targets (B6 0891 R1). */
export type ExecutorConfigLayer = 'project' | 'global';

/** Request shape for {@link setExecutorAvailability}. */
export interface SetExecutorAvailabilityRequest {
    /** Requested layer; the actual target is where the executor is declared — a project fragment wins when both layers declare the name (B6 0891 R1). */
    layer: ExecutorConfigLayer;
    /** Project root used for project-path resolution and layer discovery. */
    projectRoot: string;
    /** Exact executor entry name — the updater never creates entries. */
    executor: string;
    /** `false` for a recovery, or an {@link ExecutorDisabledUpdate} object for an automatic disable. */
    disabled: boolean | ExecutorDisabledUpdate;
}

/**
 * Ownership object an AUTOMATIC caller writes for a disable (B6 0890 R2).
 * `operator` is human-only — bare booleans — and never valid here.
 */
export interface ExecutorDisabledUpdate {
    owner: 'quota' | 'probe';
    /** RFC 3339 timestamp carried from the observation. */
    since: string;
    /** Cause label, e.g. `agent.quota.exhausted <executor>`. */
    reason: string;
    /** 1740: optional UTC reset time the quota window recovers at; omitted = unknown. */
    resets_at?: string;
}

const DEFAULT_LOCK_RETRY = { delayMs: 50, maxAttempts: 40 } as const;
let lockRetry: { delayMs: number; maxAttempts: number } = DEFAULT_LOCK_RETRY;

/**
 * Test seam: shrink the live-lock wait (default 40 × 50 ms ≈ 2 s) so contention tests do not
 * sleep through the full production budget. `undefined` restores the default.
 */
export function setExecutorLockRetryForTests(retry: { delayMs: number; maxAttempts: number } | undefined): void {
    lockRetry = retry ?? DEFAULT_LOCK_RETRY;
}

/**
 * Flip `agent.executors[<exact name>].disabled` in the layer where the executor is
 * declared (B6 0891 R1): `layer: 'project'` targets the project fragment only;
 * `layer: 'global'` targets the global file (`~/.config/spur/config.yaml`, per the
 * loader's path resolution) unless a project fragment also declares the name —
 * the project layer wins when both declare it. Global writes ride the identical
 * backup/atomic-rename/conflict-detection path (B6 0891 R2); the untouched layer's
 * file is left byte-identical.
 *
 * Errors are the {@link ExecutorUpdateError} codes documented on
 * {@link updateConfigDocument}; a missing target is a structured no-op,
 * never a created file.
 */
export async function setExecutorAvailability(
    request: SetExecutorAvailabilityRequest,
): Promise<SetExecutorAvailabilityResult> {
    if (request.executor.length === 0) {
        throw new ExecutorUpdateError('INVALID_CONFIG', 'executor name must be a non-empty string');
    }
    assertDisabledArgument(request.disabled);
    const projectPath = join(request.projectRoot, '.spur', 'config.yaml');
    let targetPath: string;
    if (request.layer === 'project') {
        targetPath = projectPath;
    } else {
        // Explicit `cwd` keeps the project layer even under SPUR_SKIP_PROJECT_CONFIG
        // (0817); SPUR_SKIP_GLOBAL_CONFIG suppresses the global layer (hermetic tests).
        const layers = resolveConfigLayers(request.projectRoot);
        if (layers.project !== undefined && (await declaresExecutor(layers.project, request.executor))) {
            targetPath = layers.project;
        } else if (layers.global !== undefined) {
            targetPath = layers.global;
        } else if (layers.project !== undefined) {
            // Global suppressed/absent and the name is not declared in the project layer.
            return { status: 'unchanged', reason: 'missing-executor' };
        } else {
            return { status: 'unchanged', reason: 'missing-file' };
        }
    }
    return applyExecutorAvailabilityAtPath(targetPath, request.executor, request.disabled);
}

/**
 * Read all executor names declared under `agent.executors` in a config file.
 * Returns an empty set if the file does not exist, is invalid YAML, or lacks executors.
 */
export async function getDeclaredExecutorNames(configPath: string): Promise<Set<string>> {
    let content: string;
    try {
        content = await readFile(configPath, 'utf8');
    } catch {
        return new Set();
    }
    const doc = parseDocument(content);
    if (doc.errors.length > 0) return new Set();
    const executors = doc.get('agent');
    if (!isMap(executors)) return new Set();
    const seq = executors.get('executors');
    if (!isSeq(seq)) return new Set();
    const names = new Set<string>();
    for (const item of seq.items) {
        if (isAlias(item) || !isMap(item)) continue;
        const nameNode = item.get('name', true);
        if (isScalar(nameNode) && typeof nameNode.value === 'string' && nameNode.value.length > 0) {
            names.add(nameNode.value);
        }
    }
    return names;
}

/**
 * Cheap declaration probe: does this config file's `agent.executors` sequence name
 * `executorName`? Parse errors surface to the caller only when this layer becomes
 * the write target; a broken OTHER layer must not block a legitimate global write.
 */
export async function declaresExecutor(configPath: string, executorName: string): Promise<boolean> {
    const names = await getDeclaredExecutorNames(configPath);
    return names.has(executorName);
}

/** The one value a config updater changes: `key` of the mapping `entry`. */
export interface ConfigValueEdit {
    entry: YAMLMap;
    key: string;
    value: unknown;
}

/**
 * Write core shared by every single-value config updater: replace one value in the file text
 * (every other byte and the file mode survive) under a per-path lock with
 * external-edit conflict detection, backed up to `<path>.bak`, committed by atomic rename,
 * then cache-invalidated. `plan` returns a no-op reason to leave the file untouched, or
 * the edit to commit; a missing file is the no-op `missing-file`.
 *
 * Errors: `INVALID_CONFIG` (malformed / ambiguous YAML, symlinked config, bad
 * arguments), `CONFIG_CONFLICT` (the file changed underneath the read-modify-write),
 * `CONFIG_WRITE_FAILED` (lock or atomic write failure).
 */
export async function updateConfigDocument<R extends string>(
    configPath: string,
    plan: (doc: Document) => R | ConfigValueEdit,
): Promise<{ status: 'updated' } | { status: 'unchanged'; reason: R | 'missing-file' }> {
    let original: Awaited<ReturnType<typeof stat>>;
    try {
        original = await stat(configPath);
    } catch {
        return { status: 'unchanged', reason: 'missing-file' };
    }
    const link = await lstat(configPath);
    if (link.isSymbolicLink()) {
        throw new ExecutorUpdateError(
            'INVALID_CONFIG',
            `config is a symlink — refusing to edit through it: ${configPath}`,
        );
    }

    return withLock(`${configPath}.lock`, async () => {
        const content = await readFile(configPath, 'utf8');
        const baseline = await stat(configPath);

        const doc = parseDocument(content);
        if (doc.errors.length > 0) {
            throw new ExecutorUpdateError(
                'INVALID_CONFIG',
                `config is not valid YAML: ${doc.errors[0]?.message ?? 'unknown parse error'}`,
            );
        }
        const planned = plan(doc);
        if (typeof planned === 'string') return { status: 'unchanged', reason: planned };

        // Validation lives at the document level (parse + entry shapes above): a
        // name-only project fragment is a legitimate update target (0797 R1), so a
        // full effective-config load must not gate the write. The write touches the
        // project document alone.

        const serialized = applyConfigEdit(content, doc, planned);
        const tmpPath = join(dirname(configPath), `.${basename(configPath)}.tmp-${process.pid}`);
        try {
            // External editors do not honor our lock — detect their changes before commit.
            const latest = await stat(configPath);
            if (latest.mtimeMs !== baseline.mtimeMs || latest.size !== baseline.size || latest.ino !== baseline.ino) {
                throw new ExecutorUpdateError(
                    'CONFIG_CONFLICT',
                    `config changed on disk while the update was prepared — re-run to reapply: ${configPath}`,
                );
            }
            // B6 R4: keep the pre-write bytes beside the config. One rolling backup —
            // quota churn rewrites often, so timestamped copies would pile up.
            const backupPath = `${configPath}.bak`;
            await writeFile(backupPath, content, { mode: original.mode & 0o777 });
            await chmod(backupPath, original.mode & 0o777);
            const tmp = await open(tmpPath, 'wx', original.mode & 0o777);
            try {
                await tmp.writeFile(serialized, 'utf8');
                await tmp.sync();
            } finally {
                await tmp.close();
            }
            await rename(tmpPath, configPath);
            await chmod(configPath, original.mode & 0o777);
        } catch (error) {
            try {
                await unlink(tmpPath);
            } catch {
                // temp cleanup is best-effort — never mask the primary failure
            }
            if (error instanceof ExecutorUpdateError) throw error;
            throw new ExecutorUpdateError(
                'CONFIG_WRITE_FAILED',
                `failed to commit config update: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        invalidateSpurConfig(configPath);
        return { status: 'updated' };
    });
}

/**
 * Outcome of one {@link transactConfigDocument} mutation: `commit: false` leaves the file untouched
 * and returns `result`; `commit: true` commits the edited document atomically and returns `result`.
 * `mutate` may throw to reject the transaction (the lock is always released).
 */
export interface ConfigDocumentMutation<R> {
    commit: boolean;
    result: R;
}

/**
 * Shared config-file transaction: per-path lock, YAML document edit, external-edit conflict check,
 * rolling `.bak` backup, atomic rename and config-cache invalidation. This is the ONE writer
 * primitive every structured config editor composes (executor availability, managed fleet
 * declarations, scheduler jobs). `mutate` receives the raw bytes (for content-hash revisions) and
 * the parsed document; a missing or symlinked file is `INVALID_CONFIG` — this never creates files.
 */
export async function transactConfigDocument<R>(
    configPath: string,
    mutate: (input: { raw: string; doc: Document }) => ConfigDocumentMutation<R>,
): Promise<R> {
    let original: Awaited<ReturnType<typeof stat>>;
    try {
        original = await stat(configPath);
    } catch {
        throw new ExecutorUpdateError('INVALID_CONFIG', `config file does not exist: ${configPath}`);
    }
    const link = await lstat(configPath);
    if (link.isSymbolicLink()) {
        throw new ExecutorUpdateError(
            'INVALID_CONFIG',
            `config is a symlink — refusing to edit through it: ${configPath}`,
        );
    }
    return withLock(`${configPath}.lock`, async () => {
        const content = await readFile(configPath, 'utf8');
        const baseline = await stat(configPath);
        const doc = parseDocument(content);
        if (doc.errors.length > 0) {
            throw new ExecutorUpdateError(
                'INVALID_CONFIG',
                `config is not valid YAML: ${doc.errors[0]?.message ?? 'unknown parse error'}`,
            );
        }
        const outcome = mutate({ raw: content, doc });
        if (!outcome.commit) return outcome.result;
        const serialized = String(doc);
        const tmpPath = join(dirname(configPath), `.${basename(configPath)}.tmp-${process.pid}`);
        try {
            // External editors do not honor our lock — detect their changes before commit.
            const latest = await stat(configPath);
            if (latest.mtimeMs !== baseline.mtimeMs || latest.size !== baseline.size || latest.ino !== baseline.ino) {
                throw new ExecutorUpdateError(
                    'CONFIG_CONFLICT',
                    `config changed on disk while the update was prepared — re-run to reapply: ${configPath}`,
                );
            }
            // B6 R4: keep the pre-write bytes beside the config. One rolling backup —
            // quota churn rewrites often, so timestamped copies would pile up.
            const backupPath = `${configPath}.bak`;
            await writeFile(backupPath, content, { mode: original.mode & 0o777 });
            await chmod(backupPath, original.mode & 0o777);
            const tmp = await open(tmpPath, 'wx', original.mode & 0o777);
            try {
                await tmp.writeFile(serialized, 'utf8');
                await tmp.sync();
            } finally {
                await tmp.close();
            }
            await rename(tmpPath, configPath);
            await chmod(configPath, original.mode & 0o777);
        } catch (error) {
            try {
                await unlink(tmpPath);
            } catch {
                // temp cleanup is best-effort — never mask the primary failure
            }
            if (error instanceof ExecutorUpdateError) throw error;
            throw new ExecutorUpdateError(
                'CONFIG_WRITE_FAILED',
                `failed to commit config update: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        invalidateSpurConfig(configPath);
        return outcome.result;
    });
}

/**
 * Apply one edit to the file text. Re-serializing the document would re-wrap unrelated long lines,
 * so only the edited value is spliced; the result must parse to exactly the edited document, else
 * the document itself is serialized (correct, but reformatted).
 */
function applyConfigEdit(content: string, doc: Document, edit: ConfigValueEdit): string {
    const spliced = spliceConfigValue(content, edit);
    edit.entry.set(edit.key, edit.value);
    if (spliced !== undefined) {
        const reparsed = parseDocument(spliced);
        if (reparsed.errors.length === 0 && isDeepStrictEqual(reparsed.toJS(), doc.toJS())) return spliced;
    }
    return doc.toString({ lineWidth: 0 });
}

/** Text of `content` with the value replaced, or added as the entry's last key; undefined when it cannot be placed. */
function spliceConfigValue(content: string, { entry, key, value }: ConfigValueEdit): string | undefined {
    const text = `${key}: ${stringify(value, { collectionStyle: 'flow', lineWidth: 0 }).trimEnd()}`;
    const existing = entry.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
    const pair = existing ?? entry.items.at(-1);
    const start = isNode(pair?.key) ? pair.key.range?.[0] : undefined;
    const rangeEnd = isNode(pair?.value) ? pair.value.range?.[1] : undefined;
    if (start === undefined || rangeEnd === undefined) return undefined;
    // A block value's range runs through its line break; that break belongs to the next line.
    const end = start + content.slice(start, rangeEnd).trimEnd().length;
    if (existing !== undefined) return content.slice(0, start) + text + content.slice(end);
    if (entry.flow) return `${content.slice(0, end)}, ${text}${content.slice(end)}`;
    const indent = ' '.repeat(start - (content.lastIndexOf('\n', start - 1) + 1));
    const newline = content.indexOf('\n', end);
    const lineEnd = newline === -1 ? content.length : newline;
    return `${content.slice(0, lineEnd)}\n${indent}${text}${content.slice(lineEnd)}`;
}

/**
 * Find the one entry called `entryName` in a named sequence. Aliases, merge keys and duplicate
 * names are refused (`INVALID_CONFIG`) rather than rewritten speculatively.
 */
export function findNamedConfigEntry(entries: YAMLSeq, entryName: string, kind: string): YAMLMap | undefined {
    const seen = new Map<string, YAMLMap>();
    for (const item of entries.items) {
        if (isAlias(item) || !isMap(item)) {
            throw new ExecutorUpdateError(
                'INVALID_CONFIG',
                `${kind} entries must be inline mappings — aliases and merge keys are not supported by the updater`,
            );
        }
        for (const pair of item.items) {
            if (isScalar(pair.key) && String(pair.key.value) === '<<') {
                throw new ExecutorUpdateError(
                    'INVALID_CONFIG',
                    `merge keys in ${kind} entries are not supported by the updater — flatten the entry first`,
                );
            }
        }
        const nameNode = item.get('name', true);
        if (!isScalar(nameNode) || typeof nameNode.value !== 'string' || nameNode.value.length === 0) continue;
        if (seen.has(nameNode.value)) {
            throw new ExecutorUpdateError(
                'INVALID_CONFIG',
                `duplicate ${kind} name "${nameNode.value}" in config — ambiguous update target`,
            );
        }
        seen.set(nameNode.value, item);
    }
    return seen.get(entryName);
}

/** Set `agent.executors[<name>].disabled` in one config file; a missing target is a structured no-op. */
async function applyExecutorAvailabilityAtPath(
    configPath: string,
    executorName: string,
    disabled: boolean | ExecutorDisabledUpdate,
): Promise<SetExecutorAvailabilityResult> {
    return updateConfigDocument<'missing-executors' | 'missing-executor' | 'already-set'>(configPath, (doc) => {
        const executors = doc.getIn(['agent', 'executors']);
        if (!isSeq(executors)) return 'missing-executors';
        const target = findNamedConfigEntry(executors, executorName, 'executor');
        if (target === undefined) return 'missing-executor';
        if (disabledMatches(target.get('disabled', true), disabled)) return 'already-set';
        const value =
            typeof disabled === 'boolean'
                ? disabled
                : {
                      owner: disabled.owner,
                      since: disabled.since,
                      reason: disabled.reason,
                      ...(disabled.resets_at !== undefined ? { resets_at: disabled.resets_at } : {}),
                  };
        return { entry: target, key: 'disabled', value };
    });
}

/** Validate the `disabled` argument (B6 0890 R2): boolean, or quota/probe ownership object. */
function assertDisabledArgument(disabled: boolean | ExecutorDisabledUpdate): void {
    if (typeof disabled === 'boolean') return;
    if (disabled.owner !== 'quota' && disabled.owner !== 'probe') {
        throw new ExecutorUpdateError(
            'INVALID_CONFIG',
            `disabled.owner must be "quota" or "probe", received ${JSON.stringify(disabled.owner)}`,
        );
    }
    if (typeof disabled.since !== 'string' || !isRfc3339Timestamp(disabled.since)) {
        throw new ExecutorUpdateError('INVALID_CONFIG', 'disabled.since must be an RFC 3339 timestamp string');
    }
    if (typeof disabled.reason !== 'string' || disabled.reason.length === 0) {
        throw new ExecutorUpdateError('INVALID_CONFIG', 'disabled.reason must be a non-empty string');
    }
    if (
        disabled.resets_at !== undefined &&
        (typeof disabled.resets_at !== 'string' || !isRfc3339Timestamp(disabled.resets_at))
    ) {
        throw new ExecutorUpdateError('INVALID_CONFIG', 'disabled.resets_at must be an RFC 3339 timestamp string');
    }
}

/** Byte-stable no-op test (B6 0890 R2): scalar equality for booleans, field equality for objects. */
function disabledMatches(current: unknown, desired: boolean | ExecutorDisabledUpdate): boolean {
    if (typeof desired === 'boolean') {
        return current !== undefined && isScalar(current) && current.value === desired;
    }
    if (current === undefined || !isMap(current)) return false;
    return (
        current.get('owner') === desired.owner &&
        current.get('since') === desired.since &&
        current.get('reason') === desired.reason &&
        current.get('resets_at') === desired.resets_at
    );
}

/** Exclusive per-path lock. Recovers a lock only when its owner is confirmed dead. */
async function withLock<T>(lockPath: string, fn: () => Promise<T>): Promise<T> {
    let holder: Awaited<ReturnType<typeof open>> | undefined;
    const { delayMs, maxAttempts } = lockRetry;
    for (let attempt = 0; attempt < maxAttempts && holder === undefined; attempt++) {
        try {
            holder = await open(lockPath, 'wx');
        } catch (error) {
            // Only an existing lock file is contention. Anything else (EACCES on a read-only
            // config dir, ENOENT, ENOSPC) used to be misreported as "held by a live process"
            // after sleeping through the whole retry budget.
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                throw new ExecutorUpdateError(
                    'CONFIG_WRITE_FAILED',
                    `could not create config update lock ${lockPath}: ${error instanceof Error ? error.message : String(error)}`,
                );
            }
            const reclaimed = await reclaimIfDead(lockPath);
            if (!reclaimed) {
                if (attempt === maxAttempts - 1) {
                    throw new ExecutorUpdateError(
                        'CONFIG_WRITE_FAILED',
                        `config update lock is held by a live process: ${lockPath}`,
                    );
                }
                await new Promise((resolve) => setTimeout(resolve, delayMs));
            }
        }
    }
    if (holder === undefined) {
        throw new ExecutorUpdateError('CONFIG_WRITE_FAILED', `could not acquire config update lock: ${lockPath}`);
    }
    try {
        await holder.writeFile(String(process.pid), 'utf8');
        return await fn();
    } finally {
        await holder.close();
        try {
            await unlink(lockPath);
        } catch {
            // lock release is best-effort — reclaimIfDead handles stale leftovers
        }
    }
}

async function reclaimIfDead(lockPath: string): Promise<boolean> {
    let pid: number;
    try {
        pid = Number.parseInt(await readFile(lockPath, 'utf8'), 10);
    } catch {
        return false; // unreadable lock — not confirmed dead, wait it out
    }
    if (!Number.isFinite(pid)) return false;
    try {
        process.kill(pid, 0);
        return false; // owner alive — never reclaim a live lock
    } catch {
        await unlink(lockPath).catch(() => {});
        return true; // ESRCH — owner confirmed dead
    }
}
