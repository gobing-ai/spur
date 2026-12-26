import { join } from 'node:path';
import { readPrivateRegularFile, writePrivateFileAtomic } from '@gobing-ai/spur-domain';
import type { CallerScope } from './caller-registry';
import { spurConfigDir } from './peer-certificate';

/**
 * `~/.config/spur/peers.json` (0600), written only by the gateway's pairing service (G93 1707,
 * design §3.2). Active peer records hold the outbound token and inventory; pending exchanges hold
 * staged tokens that never authorize a peer route until the exchange commits on both sides.
 */

export const PEERS_SCHEMA_VERSION = 1;

/** One project row in the read-only peer inventory (name, prefix, description, state). */
export interface PeerInventoryProject {
    name: string;
    prefix: string;
    description?: string;
    state: string;
    /** ISO instant a successful snapshot dropped this row; cleared while it is present. */
    missingSince?: string;
}

/** One fleet member row in the read-only peer inventory. */
export interface PeerInventoryMember {
    id: string;
    agent: string;
    capabilities: string[];
    state: string;
    /** Owning local project route identity (gateway prefix) the member belongs to (G93 1710). */
    project?: string;
    /** ISO instant a successful snapshot dropped this row; cleared while it is present. */
    missingSince?: string;
}

/** Gateway-owned refresh state for one peer (G93 1709 R2). */
export interface PeerSyncState {
    /** ISO instant of the last refresh attempt. */
    lastAttemptAt?: string;
    /** ISO instant of the last successful authoritative snapshot. */
    lastSuccessAt?: string;
    /** Consecutive failed attempts, used for the capped backoff. */
    consecutiveFailures: number;
    /** True when the last attempt succeeded and the peer is reachable. */
    available: boolean;
}

/** What any paired caller may read: the peer's projects and fleet members, never paths or config. */
export interface PeerInventory {
    projects: PeerInventoryProject[];
    members: PeerInventoryMember[];
}

/** Private staged inbound replacement awaiting delivery to the peer (G93 1708 R4). */
export interface PeerRotationStaging {
    /** The replacement token the peer will present on its next connection. */
    token: string;
    /** Expiry of the replacement generation. */
    expiresAt: string;
}

/** One established pairing record. Both directions share the granted scope set (capped by the invite). */
export interface PeerRecord {
    id: string;
    name: string;
    host: string;
    port: number;
    certificate: string;
    /** Private: the peer-issued credential this machine presents when calling the peer. */
    outboundToken: string;
    scopes: CallerScope[];
    inventory?: PeerInventory;
    status: 'active' | 'one-way';
    pairedAt: string;
    /** Private: staged replacement delivered to the peer; cleared once acknowledged. */
    rotationPending?: PeerRotationStaging;
    /** Refresh availability and backoff bookkeeping owned by the gateway sync (1709). */
    sync?: PeerSyncState;
}

/** One staged pairing exchange. Tokens stay inactive until the exchange commits. */
export interface PendingExchange {
    id: string;
    role: 'outbound' | 'inbound';
    peerId: string;
    name: string;
    host: string;
    port: number;
    certificate: string;
    /** Private: the credential this machine issued to the peer (inbound on commit). */
    inboundToken: string;
    /** Private: the credential the peer issued to this machine (outbound on commit). */
    outboundToken: string;
    scopes: CallerScope[];
    inventory?: PeerInventory;
    expiresAt: string;
    state: 'pending' | 'committed';
    inviteId?: string;
}

/** The on-disk peer store document. */
export interface PeersFile {
    schemaVersion: number;
    peers: PeerRecord[];
    pending: PendingExchange[];
}

/** Malformed or insecure peer store; the pairing service fails closed on it. */
export class PeerStoreError extends Error {
    override name = 'PeerStoreError';
}

/** Where the peer store lives: `~/.config/spur/peers.json`. */
export function peersFilePath(env: Record<string, string | undefined>): string {
    return env.SPUR_PEERS_FILE?.trim() || join(spurConfigDir(env), 'peers.json');
}

/** A fresh peer store document with no peers or pending exchanges. */
export function emptyPeersFile(): PeersFile {
    return { schemaVersion: PEERS_SCHEMA_VERSION, peers: [], pending: [] };
}

function parseInventory(raw: unknown): PeerInventory | undefined {
    if (raw === undefined) return undefined;
    if (raw === null || typeof raw !== 'object') throw new PeerStoreError('peers.json has a malformed inventory');
    const value = raw as { projects?: unknown; members?: unknown };
    if (!Array.isArray(value.projects) || !Array.isArray(value.members)) {
        throw new PeerStoreError('peers.json has a malformed inventory');
    }
    return { projects: value.projects as PeerInventoryProject[], members: value.members as PeerInventoryMember[] };
}

function stringField(entry: Record<string, unknown>, key: string, path: string): string {
    const value = entry[key];
    if (typeof value !== 'string' || value === '') {
        throw new PeerStoreError(`peers.json ${path} is missing ${key}`);
    }
    return value;
}

function numberField(entry: Record<string, unknown>, key: string, path: string): number {
    const value = entry[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 65535) {
        throw new PeerStoreError(`peers.json ${path} has an invalid ${key}`);
    }
    return value;
}

function scopesField(entry: Record<string, unknown>, path: string): CallerScope[] {
    const value = entry.scopes;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        throw new PeerStoreError(`peers.json ${path} has invalid scopes`);
    }
    return [...(value as CallerScope[])];
}

function parseRotationStaging(raw: unknown, path: string): PeerRotationStaging | undefined {
    if (raw === undefined) return undefined;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new PeerStoreError(`peers.json ${path} has a malformed rotationPending`);
    }
    const entry = raw as Record<string, unknown>;
    if (
        typeof entry.token !== 'string' ||
        entry.token === '' ||
        typeof entry.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(entry.expiresAt))
    ) {
        throw new PeerStoreError(`peers.json ${path} has a malformed rotationPending`);
    }
    return { token: entry.token, expiresAt: entry.expiresAt };
}

function parseSyncState(raw: unknown, path: string): PeerSyncState | undefined {
    if (raw === undefined) return undefined;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new PeerStoreError(`peers.json ${path} has a malformed sync state`);
    }
    const entry = raw as Record<string, unknown>;
    if (typeof entry.available !== 'boolean') {
        throw new PeerStoreError(`peers.json ${path} has a malformed sync state`);
    }
    const consecutiveFailures = entry.consecutiveFailures;
    if (typeof consecutiveFailures !== 'number' || !Number.isInteger(consecutiveFailures) || consecutiveFailures < 0) {
        throw new PeerStoreError(`peers.json ${path} has a malformed sync state`);
    }
    const isoOrUndefined = (key: 'lastAttemptAt' | 'lastSuccessAt'): string | undefined => {
        const value = entry[key];
        if (value === undefined) return undefined;
        if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
            throw new PeerStoreError(`peers.json ${path} has a malformed sync state`);
        }
        return value;
    };
    const lastAttemptAt = isoOrUndefined('lastAttemptAt');
    const lastSuccessAt = isoOrUndefined('lastSuccessAt');
    return {
        ...(lastAttemptAt === undefined ? {} : { lastAttemptAt }),
        ...(lastSuccessAt === undefined ? {} : { lastSuccessAt }),
        consecutiveFailures,
        available: entry.available,
    };
}

function parsePeerEntry(raw: unknown, index: number): PeerRecord {
    const path = `peers[${index}]`;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new PeerStoreError(`peers.json ${path} must be an object`);
    }
    const entry = raw as Record<string, unknown>;
    const id = stringField(entry, 'id', path);
    const name = stringField(entry, 'name', path);
    const host = stringField(entry, 'host', path);
    const port = numberField(entry, 'port', path);
    const certificate = stringField(entry, 'certificate', path);
    const outboundToken = stringField(entry, 'outboundToken', path);
    const scopes = scopesField(entry, path);
    const status = entry.status === 'one-way' ? 'one-way' : 'active';
    const pairedAt = typeof entry.pairedAt === 'string' ? entry.pairedAt : new Date(0).toISOString();
    const inventory = parseInventory(entry.inventory);
    const rotationPending = parseRotationStaging(entry.rotationPending, path);
    const sync = parseSyncState(entry.sync, path);
    return {
        id,
        name,
        host,
        port,
        certificate,
        outboundToken,
        scopes,
        status,
        pairedAt,
        ...(inventory === undefined ? {} : { inventory }),
        ...(rotationPending === undefined ? {} : { rotationPending }),
        ...(sync === undefined ? {} : { sync }),
    };
}

function parsePendingEntry(raw: unknown, index: number): PendingExchange {
    const path = `pending[${index}]`;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new PeerStoreError(`peers.json ${path} must be an object`);
    }
    const entry = raw as Record<string, unknown>;
    const id = stringField(entry, 'id', path);
    const role = entry.role === 'inbound' ? 'inbound' : 'outbound';
    const peerId = stringField(entry, 'peerId', path);
    const name = stringField(entry, 'name', path);
    const host = stringField(entry, 'host', path);
    const port = numberField(entry, 'port', path);
    const certificate = stringField(entry, 'certificate', path);
    const inboundToken = stringField(entry, 'inboundToken', path);
    const outboundToken = stringField(entry, 'outboundToken', path);
    const scopes = scopesField(entry, path);
    const expiresAt = stringField(entry, 'expiresAt', path);
    const state = entry.state === 'committed' ? 'committed' : 'pending';
    const inventory = parseInventory(entry.inventory);
    const inviteId = typeof entry.inviteId === 'string' ? entry.inviteId : undefined;
    return {
        id,
        role,
        peerId,
        name,
        host,
        port,
        certificate,
        inboundToken,
        outboundToken,
        scopes,
        expiresAt,
        state,
        ...(inventory === undefined ? {} : { inventory }),
        ...(inviteId === undefined ? {} : { inviteId }),
    };
}

/** Parse one peers.json body; any malformed field fails closed with a typed error. */
export function parsePeersFile(text: string): PeersFile {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new PeerStoreError('peers.json is not valid JSON');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new PeerStoreError('peers.json must be an object');
    }
    const doc = parsed as Record<string, unknown>;
    if (doc.schemaVersion !== PEERS_SCHEMA_VERSION) {
        throw new PeerStoreError(`peers.json has unsupported schemaVersion ${JSON.stringify(doc.schemaVersion)}`);
    }
    if (!Array.isArray(doc.peers) || !Array.isArray(doc.pending)) {
        throw new PeerStoreError('peers.json is missing its peers or pending arrays');
    }
    return {
        schemaVersion: PEERS_SCHEMA_VERSION,
        peers: doc.peers.map(parsePeerEntry),
        pending: doc.pending.map(parsePendingEntry),
    };
}

/** Read the peer store; an absent file is empty, while an insecure or malformed file fails closed. */
export function readPeersFile(env: Record<string, string | undefined>): PeersFile {
    const path = peersFilePath(env);
    const read = readPrivateRegularFile(path);
    if (read.kind === 'absent') return emptyPeersFile();
    if (read.kind !== 'ok') {
        throw new PeerStoreError(
            `peer store at ${path} is insecure or unreadable (expected a readable 0600 regular file)`,
        );
    }
    return parsePeersFile(read.text);
}

/** Persist the peer store atomically at 0600. */
export function writePeersFile(env: Record<string, string | undefined>, store: PeersFile): void {
    writePrivateFileAtomic(
        peersFilePath(env),
        `${JSON.stringify({ schemaVersion: PEERS_SCHEMA_VERSION, peers: store.peers, pending: store.pending }, null, 2)}\n`,
    );
}

/** Validate one inventory payload received from a peer; throws PeerStoreError on a malformed shape. */
export function parsePeerInventoryPayload(raw: unknown): PeerInventory {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new PeerStoreError('peer answered with a malformed inventory');
    }
    const value = raw as { projects?: unknown; members?: unknown };
    if (!Array.isArray(value.projects) || !Array.isArray(value.members)) {
        throw new PeerStoreError('peer answered with a malformed inventory');
    }
    return {
        projects: value.projects as PeerInventory['projects'],
        members: value.members as PeerInventory['members'],
    };
}
