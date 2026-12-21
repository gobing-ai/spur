import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { readTextFileOrNull, tryAcquireFileLockSync, writePrivateFileAtomic } from '@gobing-ai/spur-domain';

/**
 * Machine-local per-caller credentials (task 1656 R2).
 *
 * The registry is a 0600 JSON file under ~/.config/spur/ (`SPUR_CALLERS_FILE` overrides it for
 * tests and isolated hubs). It stores only SHA-256 token digests — the raw opaque token is
 * returned once to the issuing operator's stdout and never persisted. Authorization re-reads
 * the registry on every request, so rotation and revocation take effect immediately and a
 * malformed/unreadable registry fails closed (no caller matches; only the legacy operator token
 * still authenticates).
 */

export type CallerScope = 'mcp:read' | 'mcp:write' | 'a2a:send' | 'worker';

/** Every scope a caller credential can hold. */
export const CALLER_SCOPE_VALUES: readonly CallerScope[] = ['mcp:read', 'mcp:write', 'a2a:send', 'worker'];

/** Caller ids reserved for the built-in principals — never issuable. */
export const RESERVED_CALLER_IDS: readonly string[] = ['operator', 'anonymous'];

const CALLER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const REGISTRY_SCHEMA_VERSION = 1;
const LOCK_TTL_MS = 30_000;

/** Exact project + member binding carried by a pull-lane worker credential. */
export interface CallerBoundMember {
    project: string;
    member: string;
}

/** One persisted caller record: identity, digest, scopes and optional project/member binding. */
export interface CallerRecord {
    callerId: string;
    tokenHash: string;
    scopes: CallerScope[];
    boundMember?: CallerBoundMember;
    createdAt: string;
    expiresAt?: string;
}

/** The on-disk registry document. */
export interface CallerRegistry {
    schemaVersion: number;
    callers: CallerRecord[];
}

/** The authenticated principal an authorized request carries. */
export interface CallerPrincipal {
    callerId: string;
    scopes: readonly CallerScope[];
    boundMember?: CallerBoundMember;
    /** True for the legacy `server.*.authEnv` shared token: maps to `operator` with all scopes. */
    legacyOperator?: boolean;
    /** True for an `allowUnauthenticated` loopback request: no scopes, cannot claim or write. */
    anonymous?: boolean;
}

/** Invalid or missing registry/caller state; the message names the offending field. */
export class CallerRegistryError extends Error {
    override name = 'CallerRegistryError';
}

/** Where the registry lives: `SPUR_CALLERS_FILE` else `~/.config/spur/callers.json`. */
export function callerRegistryPath(env: Record<string, string | undefined> = getEnvVars()): string {
    const override = env.SPUR_CALLERS_FILE?.trim();
    if (override !== undefined && override !== '') return override;
    return join(homedir(), '.config', 'spur', 'callers.json');
}

/** The legacy operator principal: the shared authEnv token, all scopes. */
export function operatorPrincipal(): CallerPrincipal {
    return { callerId: 'operator', scopes: CALLER_SCOPE_VALUES, legacyOperator: true };
}

/** The loopback unauthenticated principal: no identity, no scopes. */
export function anonymousPrincipal(): CallerPrincipal {
    return { callerId: 'anonymous', scopes: [], anonymous: true };
}

/** True when the principal holds `scope` (operator holds all of them). */
export function hasCallerScope(principal: CallerPrincipal, scope: CallerScope): boolean {
    if (principal.legacyOperator === true) return true;
    return principal.scopes.includes(scope);
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Compare two hex digests without short-circuiting on the first differing byte. */
function sameDigest(a: string, b: string): boolean {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    if (left.length === 0 || left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

function validateScopes(scopes: readonly string[]): CallerScope[] {
    const out: CallerScope[] = [];
    for (const scope of scopes) {
        if (!(CALLER_SCOPE_VALUES as readonly string[]).includes(scope)) {
            throw new CallerRegistryError(
                `unknown scope "${scope}" — accepted scopes: ${CALLER_SCOPE_VALUES.join(', ')}`,
            );
        }
        if (!out.includes(scope as CallerScope)) out.push(scope as CallerScope);
    }
    if (out.length === 0) {
        throw new CallerRegistryError('at least one --scope is required (mcp:read, mcp:write, a2a:send, worker)');
    }
    return out;
}

function validateCallerId(callerId: string): string {
    const trimmed = callerId.trim();
    if (!CALLER_ID_PATTERN.test(trimmed)) {
        throw new CallerRegistryError(
            `invalid callerId "${callerId}" — lowercase alphanumeric with . _ - (max 64 chars), starting alphanumeric`,
        );
    }
    if (RESERVED_CALLER_IDS.includes(trimmed)) {
        throw new CallerRegistryError(`"${trimmed}" is a reserved principal id and cannot be issued`);
    }
    return trimmed;
}

function parseRegistry(text: string, path: string): CallerRegistry {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new CallerRegistryError(`caller registry ${path} is not valid JSON`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new CallerRegistryError(`caller registry ${path} must be an object`);
    }
    const doc = parsed as Record<string, unknown>;
    if (doc.schemaVersion !== REGISTRY_SCHEMA_VERSION) {
        throw new CallerRegistryError(
            `caller registry ${path} has unsupported schemaVersion ${JSON.stringify(doc.schemaVersion)} (expected ${REGISTRY_SCHEMA_VERSION})`,
        );
    }
    if (!Array.isArray(doc.callers)) {
        throw new CallerRegistryError(`caller registry ${path} is missing its callers array`);
    }
    const callers: CallerRecord[] = [];
    for (const raw of doc.callers) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new CallerRegistryError(`caller registry ${path} has a non-object caller entry`);
        }
        const entry = raw as Record<string, unknown>;
        if (typeof entry.callerId !== 'string' || typeof entry.tokenHash !== 'string') {
            throw new CallerRegistryError(`caller registry ${path} has an entry without callerId/tokenHash`);
        }
        const scopes = Array.isArray(entry.scopes) ? validateScopes(entry.scopes as string[]) : null;
        if (scopes === null) {
            throw new CallerRegistryError(`caller registry ${path} entry "${entry.callerId}" has no scopes`);
        }
        const boundRaw = entry.boundMember as Record<string, unknown> | undefined;
        const boundMember =
            boundRaw !== undefined &&
            boundRaw !== null &&
            typeof boundRaw.project === 'string' &&
            typeof boundRaw.member === 'string'
                ? { project: boundRaw.project, member: boundRaw.member }
                : undefined;
        const record: CallerRecord = {
            callerId: entry.callerId,
            tokenHash: entry.tokenHash,
            scopes,
            createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date(0).toISOString(),
        };
        if (boundMember !== undefined) record.boundMember = boundMember;
        if (typeof entry.expiresAt === 'string') record.expiresAt = entry.expiresAt;
        callers.push(record);
    }
    return { schemaVersion: REGISTRY_SCHEMA_VERSION, callers };
}

/** Read the registry; an absent file is an empty registry, a malformed file throws. */
function readRegistry(path: string): CallerRegistry {
    const text = readTextFileOrNull(path);
    if (text === null) {
        // Absent file → empty registry. A permission-denied read is indistinguishable through the
        // text helper and fails closed downstream (no caller resolves; issue/rotate still work).
        return { schemaVersion: REGISTRY_SCHEMA_VERSION, callers: [] };
    }
    return parseRegistry(text, path);
}

/** Serialize registry mutations across processes with an O_EXCL lock and a stale-lock break. */
function withRegistryLock<T>(path: string, fn: () => T): T {
    const lock = `${path}.lock`;
    const deadline = Date.now() + LOCK_TTL_MS;
    let handle = tryAcquireFileLockSync(lock, LOCK_TTL_MS);
    while (handle === null) {
        // Bounded spin: registry mutations are tiny; a live lock normally releases in milliseconds.
        if (Date.now() > deadline) {
            throw new CallerRegistryError(`caller registry ${path} is locked by another process (${lock})`);
        }
        Bun.sleepSync(10);
        handle = tryAcquireFileLockSync(lock, LOCK_TTL_MS);
    }
    try {
        return fn();
    } finally {
        handle.release();
    }
}

function writeRegistry(path: string, registry: CallerRegistry): void {
    const content = `${JSON.stringify({ schemaVersion: registry.schemaVersion, callers: registry.callers }, null, 2)}\n`;
    writePrivateFileAtomic(path, content);
}

function mintToken(): string {
    return randomBytes(32).toString('hex');
}

/** Input for {@link issueCaller}: identity, scopes, optional binding and expiry. */
export interface IssueCallerInput {
    callerId: string;
    scopes: readonly string[];
    boundMember?: CallerBoundMember;
    /** Relative path of the project the caller is bound to (required with boundMember). */
    expiresAt?: string;
    registryPath?: string;
}

/** Issue one caller credential: returns the raw token ONCE and persists only its SHA-256 digest. */
export function issueCaller(input: IssueCallerInput): { token: string; record: CallerRecord } {
    const path = input.registryPath ?? callerRegistryPath();
    const callerId = validateCallerId(input.callerId);
    const scopes = validateScopes(input.scopes);
    const boundMember =
        input.boundMember === undefined
            ? undefined
            : {
                  project: input.boundMember.project.trim(),
                  member: input.boundMember.member.trim(),
              };
    if (boundMember !== undefined && (boundMember.project === '' || boundMember.member === '')) {
        throw new CallerRegistryError('--project and --member are both required when binding a caller to a member');
    }
    const token = mintToken();
    const record: CallerRecord = {
        callerId,
        tokenHash: sha256Hex(token),
        scopes,
        createdAt: new Date().toISOString(),
        ...(boundMember !== undefined ? { boundMember } : {}),
        ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    };
    withRegistryLock(path, () => {
        const registry = readRegistry(path);
        if (registry.callers.some((entry) => entry.callerId === callerId)) {
            throw new CallerRegistryError(
                `caller "${callerId}" already exists — use caller-rotate to replace its token`,
            );
        }
        registry.callers.push(record);
        writeRegistry(path, registry);
    });
    return { token, record };
}

/** Atomically replace one caller's token digest; returns the new raw token once. */
export function rotateCaller(callerId: string, registryPath?: string): { token: string; record: CallerRecord } {
    const path = registryPath ?? callerRegistryPath();
    const id = callerId.trim();
    const token = mintToken();
    const record = withRegistryLock(path, () => {
        const registry = readRegistry(path);
        const entry = registry.callers.find((item) => item.callerId === id);
        if (entry === undefined) {
            throw new CallerRegistryError(`unknown caller "${id}" — issue it first with caller-issue`);
        }
        entry.tokenHash = sha256Hex(token);
        writeRegistry(path, registry);
        return { ...entry };
    });
    return { token, record };
}

/** Remove one caller; returns the revoked record. */
export function revokeCaller(callerId: string, registryPath?: string): CallerRecord {
    const path = registryPath ?? callerRegistryPath();
    const id = callerId.trim();
    return withRegistryLock(path, () => {
        const registry = readRegistry(path);
        const index = registry.callers.findIndex((item) => item.callerId === id);
        if (index < 0) {
            throw new CallerRegistryError(`unknown caller "${id}" — nothing to revoke`);
        }
        const [removed] = registry.callers.splice(index, 1);
        writeRegistry(path, registry);
        return removed as CallerRecord;
    });
}

/**
 * Resolve a presented bearer token against the registry (re-read per request, fail closed).
 * Returns `null` for unknown, expired, or any unreadable/malformed registry state.
 */
export function resolveCallerToken(
    token: string,
    options: { registryPath?: string; now?: number } = {},
): CallerPrincipal | null {
    if (token === '') return null;
    const path = options.registryPath ?? callerRegistryPath();
    let registry: CallerRegistry;
    try {
        registry = readRegistry(path);
    } catch {
        return null;
    }
    const digest = sha256Hex(token);
    for (const entry of registry.callers) {
        if (!sameDigest(digest, entry.tokenHash)) continue;
        if (entry.expiresAt !== undefined) {
            const expires = Date.parse(entry.expiresAt);
            if (!Number.isFinite(expires) || expires <= (options.now ?? Date.now())) return null;
        }
        return {
            callerId: entry.callerId,
            scopes: entry.scopes,
            ...(entry.boundMember !== undefined ? { boundMember: entry.boundMember } : {}),
        };
    }
    return null;
}
