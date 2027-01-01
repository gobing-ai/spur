import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { resolveProjectPrefix } from '@gobing-ai/spur-config/loader';
import { readTextFileOrNull, tryAcquireFileLockSync, writePrivateFileAtomic } from '@gobing-ai/spur-domain';
import { normalizeProjectPath } from './project-process';
import { ProjectRegistry } from './project-registry';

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

export type CallerScope =
    | 'mcp:read'
    | 'mcp:write'
    | 'a2a:send'
    | 'worker'
    | 'api'
    | 'tasks:read'
    | 'features:read'
    | 'agents:read';

/** Every scope a caller credential can hold. `api` grants no implicit MCP or A2A authority. */
export const CALLER_SCOPE_VALUES: readonly CallerScope[] = [
    'mcp:read',
    'mcp:write',
    'a2a:send',
    'worker',
    'api',
    'tasks:read',
    'features:read',
    'agents:read',
];

/** Exact project GETs granted by a single-purpose credential on both listeners. */
export const projectReaderPaths: Partial<Record<CallerScope, readonly string[]>> = {
    'tasks:read': ['/api/tasks', '/api/events/planning'],
    'features:read': ['/api/features/summary'],
    'agents:read': ['/api/agents/status'],
};

/** Caller ids reserved for the built-in principals — never issuable. */
export const RESERVED_CALLER_IDS: readonly string[] = ['operator', 'anonymous'];

const CALLER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const LEGACY_REGISTRY_SCHEMA_VERSION = 1;
const REGISTRY_SCHEMA_VERSION = 2;
const LOCK_TTL_MS = 30_000;
/** Default lifetime of a newly issued caller credential (G93 1704 R3). */
const DEFAULT_CALLER_TTL_DAYS = 90;
const MS_PER_DAY = 86_400_000;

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
    /** Canonical registered project identities this caller is limited to (registry v2 only). */
    projects?: string[];
    createdAt: string;
    expiresAt?: string;
    /** Peer-only staged replacement digest (G93 1708 R4); accepted until first use or original expiry. */
    pendingTokenHash?: string;
    /** Expiry of the staged peer replacement generation. */
    pendingExpiresAt?: string;
}

/** Internal namespace for peer records issued by the gateway pairing exchange (G93 1707). */
export const PEER_CALLER_PREFIX = 'peer:';

/** True when a caller id names an internal peer credential (never issuable publicly). */
export function isPeerCallerId(callerId: string): boolean {
    return callerId.startsWith(PEER_CALLER_PREFIX);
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
    /** Canonical registered project identities this caller is limited to, when present. */
    projects?: readonly string[];
    /** True for the shared unified operator token: maps to `operator` with all scopes. */
    legacyOperator?: boolean;
    /** True for an anonymous loopback principal: no scopes, cannot claim or write. */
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

/** Scopes the original caller held, set by a gateway that forwards under its own credential. */
export const DELEGATED_SCOPES_HEADER = 'x-spur-delegated-scopes';
/** Caller id to attribute a gateway-forwarded request to; read only beside an operator credential. */
export const DELEGATED_CALLER_HEADER = 'x-spur-delegated-caller';

/**
 * Narrow a verified principal to the scopes its request was delegated (G93 1709 R4). The gateway
 * replaces the caller's credential on a paired-peer hop, so the caller's own scopes travel beside it.
 * The header only ever removes scopes: absent leaves the principal as is, unknown values are dropped.
 */
export function narrowToDelegatedScopes(
    principal: CallerPrincipal,
    getHeader: (name: string) => string | null | undefined,
): CallerPrincipal {
    const requested = getHeader(DELEGATED_SCOPES_HEADER);
    if (requested === undefined || requested === null) return principal;
    const names = requested.split(',').map((scope) => scope.trim());
    const { legacyOperator, ...rest } = principal;
    const claimed = getHeader(DELEGATED_CALLER_HEADER)?.trim() ?? '';
    const callerId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(claimed) ? claimed : 'delegated';
    return {
        ...rest,
        callerId: legacyOperator === true ? callerId : principal.callerId,
        scopes: CALLER_SCOPE_VALUES.filter((scope) => names.includes(scope) && hasCallerScope(principal, scope)),
    };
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
        throw new CallerRegistryError(`at least one --scope is required (${CALLER_SCOPE_VALUES.join(', ')})`);
    }
    return out;
}

function validateProjectReader(scopes: CallerScope[], projects?: readonly string[], member?: unknown): void {
    const reader = scopes.find((scope) => projectReaderPaths[scope] !== undefined);
    if (!reader) return;
    if (scopes.length !== 1 || projects?.length !== 1 || member !== undefined) {
        throw new CallerRegistryError(`${reader} requires exactly one --project and no other scope or member binding`);
    }
}

function validateCallerId(callerId: string): string {
    const trimmed = callerId.trim();
    if (trimmed.startsWith('peer:')) {
        throw new CallerRegistryError(
            `"${trimmed}" uses the reserved peer: namespace; peer principals are internal records and cannot be issued here`,
        );
    }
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

/** Validate a persisted v2 project restriction list: non-empty, unique, non-blank strings. */
function validateProjects(projects: unknown, path: string, callerId: string): string[] {
    if (!Array.isArray(projects) || projects.length === 0) {
        throw new CallerRegistryError(
            `caller registry ${path} entry "${callerId}" has an invalid projects list (expected a non-empty array of canonical project identities)`,
        );
    }
    const out: string[] = [];
    for (const item of projects) {
        if (typeof item !== 'string' || item.trim() === '') {
            throw new CallerRegistryError(
                `caller registry ${path} entry "${callerId}" has an invalid project identity in its projects list`,
            );
        }
        if (!out.includes(item)) out.push(item);
    }
    return out;
}

/**
 * Resolve one `--project` selector to the canonical registered project identity (normalized path).
 * The same identity resolver (normalizeProjectPath) runs at the project server and gateway
 * boundaries; unknown or ambiguous selectors fail closed.
 */
function resolveRegisteredProject(selector: string): string {
    const wanted = selector.trim();
    if (wanted === '') throw new CallerRegistryError('project selector must not be empty');
    const snapshot = new ProjectRegistry().peek();
    if (snapshot.unreadable) {
        throw new CallerRegistryError('project registry is unreadable; cannot resolve a project selector');
    }
    const asPrefix = wanted.replace(/\/+$/, '').toLowerCase();
    const prefixed = asPrefix.startsWith('/') ? asPrefix : `/${asPrefix}`;
    const wantedPath = /^[/~.]/.test(wanted) ? normalizeProjectPath(wanted) : null;
    const matches = snapshot.projects.filter(
        (entry) =>
            entry.name === wanted ||
            resolveProjectPrefix(entry) === prefixed ||
            (wantedPath !== null && normalizeProjectPath(entry.path) === wantedPath),
    );
    if (matches.length === 0) {
        throw new CallerRegistryError(
            `unknown project "${wanted}" — register it with \`spur projects add <path>\` before limiting a caller to it`,
        );
    }
    if (matches.length > 1) {
        const identities = matches
            .map((entry) => `${entry.name} (${resolveProjectPrefix(entry) ?? entry.host ?? 'remote'})`)
            .join(', ');
        throw new CallerRegistryError(`project selector "${wanted}" is ambiguous: ${identities}`);
    }
    const entry = matches[0];
    if (entry === undefined) {
        throw new CallerRegistryError(`unknown project "${wanted}"`);
    }
    return normalizeProjectPath(entry.path);
}

function resolveRegisteredProjects(selectors: readonly string[]): string[] {
    if (selectors.length === 0) {
        throw new CallerRegistryError('at least one --project is required when limiting a caller to projects');
    }
    const out: string[] = [];
    for (const selector of selectors) {
        const identity = resolveRegisteredProject(selector);
        if (!out.includes(identity)) out.push(identity);
    }
    return out;
}

/** The schema version a registry document must be written under (v2 when any record uses projects). */
function registryVersionFor(registry: CallerRegistry): number {
    return registry.callers.some(
        (entry) =>
            entry.projects !== undefined ||
            entry.pendingTokenHash !== undefined ||
            entry.pendingExpiresAt !== undefined,
    )
        ? REGISTRY_SCHEMA_VERSION
        : LEGACY_REGISTRY_SCHEMA_VERSION;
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
    const version = doc.schemaVersion;
    if (version !== LEGACY_REGISTRY_SCHEMA_VERSION && version !== REGISTRY_SCHEMA_VERSION) {
        throw new CallerRegistryError(
            `caller registry ${path} has unsupported schemaVersion ${JSON.stringify(version)} (expected ${LEGACY_REGISTRY_SCHEMA_VERSION} or ${REGISTRY_SCHEMA_VERSION})`,
        );
    }
    const schemaVersion = version as number;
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
        const hasProjectsField = Object.hasOwn(entry, 'projects');
        if (schemaVersion === LEGACY_REGISTRY_SCHEMA_VERSION && hasProjectsField) {
            throw new CallerRegistryError(
                `caller registry ${path} entry "${entry.callerId}" uses v2-only field "projects" in schemaVersion 1`,
            );
        }
        const projects = hasProjectsField ? validateProjects(entry.projects, path, entry.callerId) : undefined;
        const hasPendingField = Object.hasOwn(entry, 'pendingTokenHash') || Object.hasOwn(entry, 'pendingExpiresAt');
        let pendingTokenHash: string | undefined;
        let pendingExpiresAt: string | undefined;
        if (hasPendingField) {
            if (schemaVersion === LEGACY_REGISTRY_SCHEMA_VERSION) {
                throw new CallerRegistryError(
                    `caller registry ${path} entry "${String(entry.callerId)}" uses v2-only peer generation fields in schemaVersion 1`,
                );
            }
            if (
                !isPeerCallerId(String(entry.callerId)) ||
                typeof entry.pendingTokenHash !== 'string' ||
                entry.pendingTokenHash === '' ||
                typeof entry.pendingExpiresAt !== 'string' ||
                !Number.isFinite(Date.parse(entry.pendingExpiresAt))
            ) {
                throw new CallerRegistryError(
                    `caller registry ${path} entry "${String(entry.callerId)}" has invalid peer generation fields`,
                );
            }
            pendingTokenHash = entry.pendingTokenHash;
            pendingExpiresAt = entry.pendingExpiresAt;
        }
        validateProjectReader(scopes, projects, entry.boundMember);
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
            ...(projects !== undefined ? { projects } : {}),
        };
        if (boundMember !== undefined) record.boundMember = boundMember;
        if (typeof entry.expiresAt === 'string') record.expiresAt = entry.expiresAt;
        if (pendingTokenHash !== undefined && pendingExpiresAt !== undefined) {
            record.pendingTokenHash = pendingTokenHash;
            record.pendingExpiresAt = pendingExpiresAt;
        }
        callers.push(record);
    }
    return { schemaVersion, callers };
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
    const content = `${JSON.stringify({ schemaVersion: registryVersionFor(registry), callers: registry.callers }, null, 2)}\n`;
    writePrivateFileAtomic(path, content);
}

function mintToken(): string {
    return randomBytes(32).toString('hex');
}

/** Input for {@link issueCaller}: identity, scopes, optional restrictions and expiry. */
export interface IssueCallerInput {
    callerId: string;
    scopes: readonly string[];
    boundMember?: CallerBoundMember;
    /** Project selectors to limit the caller to (resolved to canonical registered identities). */
    projects?: readonly string[];
    /** Explicit expiry; omitted means 90 days from `now` (G93 1704 R3). */
    expiresAt?: string;
    /** Test clock for deterministic default-expiry assertions. */
    now?: number;
    registryPath?: string;
}

/** Issue one caller credential: returns the raw token ONCE and persists only its SHA-256 digest. */
export function issueCaller(input: IssueCallerInput): { token: string; record: CallerRecord } {
    const path = input.registryPath ?? callerRegistryPath();
    const callerId = validateCallerId(input.callerId);
    const scopes = validateScopes(input.scopes);
    validateProjectReader(scopes, input.projects, input.boundMember);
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
    const projects = input.projects === undefined ? undefined : resolveRegisteredProjects(input.projects);
    const now = input.now ?? Date.now();
    const expiresAt =
        input.expiresAt === undefined
            ? new Date(now + DEFAULT_CALLER_TTL_DAYS * MS_PER_DAY).toISOString()
            : input.expiresAt;
    if (!Number.isFinite(Date.parse(expiresAt))) {
        throw new CallerRegistryError('expiresAt must be a parseable timestamp');
    }
    const token = mintToken();
    const record: CallerRecord = {
        callerId,
        tokenHash: sha256Hex(token),
        scopes,
        createdAt: new Date(now).toISOString(),
        ...(boundMember !== undefined ? { boundMember } : {}),
        ...(projects !== undefined ? { projects } : {}),
        expiresAt,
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

/** Peer-only staged generation view (raw, including pending replacement even when near expiry). */
export interface PeerCallerGeneration {
    tokenHash: string;
    expiresAt: string;
    pending?: { tokenHash: string; expiresAt: string };
}

/** Read a peer caller's active generation and its optional staged replacement (no expiry filtering). */
export function peerCallerGeneration(
    peerId: string,
    options: { registryPath?: string } = {},
): PeerCallerGeneration | null {
    const path = options.registryPath ?? callerRegistryPath();
    let registry: CallerRegistry;
    try {
        registry = readRegistry(path);
    } catch {
        return null;
    }
    const entry = registry.callers.find((item) => item.callerId === `${PEER_CALLER_PREFIX}${peerId.trim()}`);
    if (entry === undefined || entry.expiresAt === undefined) return null;
    return {
        tokenHash: entry.tokenHash,
        expiresAt: entry.expiresAt,
        ...(entry.pendingTokenHash !== undefined && entry.pendingExpiresAt !== undefined
            ? { pending: { tokenHash: entry.pendingTokenHash, expiresAt: entry.pendingExpiresAt } }
            : {}),
    };
}

/**
 * Peer-only staged replacement (G93 1708 R4): keep the active digest until first use of the
 * replacement or its original expiry, whichever comes first. Shared registry lock; never
 * extends the active generation's expiry.
 */
export function stagePeerCallerGeneration(input: {
    peerId: string;
    newToken: string;
    newExpiresAt: string;
    now?: number;
    registryPath?: string;
}): CallerRecord {
    const peerId = input.peerId.trim();
    if (peerId === '' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(peerId)) {
        throw new CallerRegistryError(`invalid peer id "${input.peerId}"`);
    }
    if (input.newToken === '') throw new CallerRegistryError('peer replacement token must not be empty');
    if (!Number.isFinite(Date.parse(input.newExpiresAt))) {
        throw new CallerRegistryError('pendingExpiresAt must be a parseable timestamp');
    }
    const path = input.registryPath ?? callerRegistryPath();
    const callerId = `${PEER_CALLER_PREFIX}${peerId}`;
    return withRegistryLock(path, () => {
        const registry = readRegistry(path);
        const entry = registry.callers.find((item) => item.callerId === callerId);
        if (entry === undefined) {
            throw new CallerRegistryError(`unknown peer caller "${callerId}" — cannot stage a replacement generation`);
        }
        entry.pendingTokenHash = sha256Hex(input.newToken);
        entry.pendingExpiresAt = input.newExpiresAt;
        writeRegistry(path, registry);
        return { ...entry };
    });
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

/**
 * Internal peer issuance boundary (G93 1707, 1704 handoff contract): the pairing exchange is the
 * sole writer of `peer:<peer id>` records. Public `issueCaller` still refuses the namespace, and
 * `resolveCallerToken` rejects peer records unless the caller is the peer listener.
 */
export function upsertPeerCaller(input: {
    peerId: string;
    token: string;
    scopes: readonly string[];
    expiresAt?: string;
    now?: number;
    registryPath?: string;
}): CallerRecord {
    const peerId = input.peerId.trim();
    // Peer ids are certificate fingerprints (uppercase Crockford base32), not the public
    // lowercase caller-id grammar — the peer namespace is the internal issuance boundary.
    if (peerId === '' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(peerId)) {
        throw new CallerRegistryError(`invalid peer id "${input.peerId}"`);
    }
    if (input.token === '') throw new CallerRegistryError('peer credential token must not be empty');
    const scopes = validateScopes(input.scopes);
    validateProjectReader(scopes);
    const callerId = `${PEER_CALLER_PREFIX}${peerId}`;
    const now = input.now ?? Date.now();
    const expiresAt = input.expiresAt ?? new Date(now + DEFAULT_CALLER_TTL_DAYS * MS_PER_DAY).toISOString();
    if (!Number.isFinite(Date.parse(expiresAt))) {
        throw new CallerRegistryError('expiresAt must be a parseable timestamp');
    }
    const record: CallerRecord = {
        callerId,
        tokenHash: sha256Hex(input.token),
        scopes,
        createdAt: new Date(now).toISOString(),
        expiresAt,
    };
    const path = input.registryPath ?? callerRegistryPath();
    withRegistryLock(path, () => {
        const registry = readRegistry(path);
        const index = registry.callers.findIndex((entry) => entry.callerId === callerId);
        if (index >= 0) registry.callers[index] = record;
        else registry.callers.push(record);
        writeRegistry(path, registry);
    });
    return record;
}

/**
 * Internal peer revocation: removes the `peer:<peer id>` record. Absent means nothing to remove
 * (`false`), so repeated unpair/cleanup stays idempotent.
 */
export function revokePeerCaller(peerId: string, options: { registryPath?: string } = {}): boolean {
    const callerId = `${PEER_CALLER_PREFIX}${peerId.trim()}`;
    const path = options.registryPath ?? callerRegistryPath();
    return withRegistryLock(path, () => {
        const registry = readRegistry(path);
        const index = registry.callers.findIndex((entry) => entry.callerId === callerId);
        if (index < 0) return false;
        registry.callers.splice(index, 1);
        writeRegistry(path, registry);
        return true;
    });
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

/** The current active record for one caller id (re-read per call; null when missing, expired or unreadable). */
export function currentCallerRecord(
    callerId: string,
    options: { registryPath?: string; now?: number } = {},
): CallerRecord | null {
    const path = options.registryPath ?? callerRegistryPath();
    let registry: CallerRegistry;
    try {
        registry = readRegistry(path);
    } catch {
        return null;
    }
    const entry = registry.callers.find((item) => item.callerId === callerId);
    if (entry === undefined) return null;
    if (entry.expiresAt !== undefined) {
        const expires = Date.parse(entry.expiresAt);
        if (!Number.isFinite(expires) || expires <= (options.now ?? Date.now())) return null;
    }
    return {
        ...entry,
        scopes: [...entry.scopes],
        ...(entry.projects === undefined ? {} : { projects: [...entry.projects] }),
        ...(entry.boundMember === undefined ? {} : { boundMember: { ...entry.boundMember } }),
    };
}

/**
 * Resolve a presented bearer token against the registry (re-read per request, fail closed).
 * Returns `null` for unknown, expired, or any unreadable/malformed registry state.
 */
function principalFromRecord(entry: CallerRecord): CallerPrincipal {
    return {
        callerId: entry.callerId,
        scopes: entry.scopes,
        ...(entry.boundMember !== undefined ? { boundMember: entry.boundMember } : {}),
        ...(entry.projects !== undefined ? { projects: [...entry.projects] } : {}),
    };
}

/**
 * Retire a peer's staged generation atomically on first use of the replacement (G93 1708 R4);
 * fail closed when the retirement write cannot be persisted so the next attempt retries.
 */
function retirePeerGeneration(
    path: string,
    callerId: string,
    presentedDigest: string,
    now: number,
): CallerRecord | null {
    try {
        return withRegistryLock(path, () => {
            const registry = readRegistry(path);
            const entry = registry.callers.find((item) => item.callerId === callerId);
            if (entry === undefined) return null;
            if (sameDigest(presentedDigest, entry.tokenHash)) return { ...entry };
            if (
                entry.pendingTokenHash === undefined ||
                !sameDigest(presentedDigest, entry.pendingTokenHash) ||
                entry.pendingExpiresAt === undefined
            ) {
                return null;
            }
            const pendingExpiry = Date.parse(entry.pendingExpiresAt);
            if (!Number.isFinite(pendingExpiry) || pendingExpiry <= now) return null;
            entry.tokenHash = entry.pendingTokenHash;
            entry.expiresAt = entry.pendingExpiresAt;
            delete entry.pendingTokenHash;
            delete entry.pendingExpiresAt;
            writeRegistry(path, registry);
            return { ...entry };
        });
    } catch {
        return null;
    }
}

/**
 * Resolve a presented bearer token against the registry (re-read per request, fail closed).
 * Returns `null` for unknown, expired, or any unreadable/malformed registry state. Peer records
 * also accept a staged replacement generation until its first authorized use or original expiry.
 */
export function resolveCallerToken(
    token: string,
    options: { registryPath?: string; now?: number; allowPeer?: boolean } = {},
): CallerPrincipal | null {
    if (token === '') return null;
    const path = options.registryPath ?? callerRegistryPath();
    let registry: CallerRegistry;
    try {
        registry = readRegistry(path);
    } catch {
        return null;
    }
    const now = options.now ?? Date.now();
    const digest = sha256Hex(token);
    for (const entry of registry.callers) {
        const peer = isPeerCallerId(entry.callerId);
        const matchesPrimary = sameDigest(digest, entry.tokenHash);
        const matchesPending =
            peer &&
            options.allowPeer === true &&
            entry.pendingTokenHash !== undefined &&
            sameDigest(digest, entry.pendingTokenHash);
        if (!matchesPrimary && !matchesPending) continue;
        // Peer records authorize only the peer listener (G93 1704 handoff, 1707).
        if (peer && options.allowPeer !== true) return null;
        if (matchesPrimary) {
            if (entry.expiresAt !== undefined) {
                const expires = Date.parse(entry.expiresAt);
                if (!Number.isFinite(expires) || expires <= now) return null;
            }
            return principalFromRecord(entry);
        }
        const pendingExpiry = Date.parse(entry.pendingExpiresAt ?? '');
        if (!Number.isFinite(pendingExpiry) || pendingExpiry <= now) return null;
        const retired = retirePeerGeneration(path, entry.callerId, digest, now);
        return retired === null ? null : principalFromRecord(retired);
    }
    return null;
}
