import { pinnedFetch } from './peer-certificate';
import { type PeerRecord, type PeerSyncState, readPeersFile, writePeersFile } from './peer-store';

/**
 * Gateway-owned peer inventory sync (G93 1709 R2, design §3.3).
 *
 * Every active paired peer is refreshed over the pinned TLS listener at 60 s, with a capped
 * ten-minute backoff after consecutive failures. A successful snapshot is authoritative: entries
 * missing from it are marked unavailable and start a seven-day retention clock before dropping.
 * A transport/credential failure marks the peer unavailable without starting any removal clock.
 * Stores are re-read before writing so an unpair or token rotation during a refresh drops the
 * stale completion instead of resurrecting a removed peer or writing with a retired credential.
 */

/** Refresh interval for a healthy peer: 60 seconds (R2). */
export const PEER_SYNC_INTERVAL_MS = 60_000;
/** Capped backoff ceiling: 10 minutes (R2). */
export const PEER_SYNC_MAX_BACKOFF_MS = 600_000;
/** Missing entries stay unavailable for seven days before dropping (R2). */
export const PEER_MISSING_RETENTION_MS = 7 * 86_400_000;
const PEER_SYNC_TIMEOUT_MS = 5_000;

/** What the sync engine needs: the peer store environment, clock and pinned fetch seam. */
export interface PeerSyncDeps {
    env: Record<string, string | undefined>;
    now?: () => number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    /** Test/failure sink; never receives credentials or peer paths. */
    onEvent?: (event: { peerId: string; outcome: 'ok' | 'failed'; reason?: string }) => void;
}

/** Gateway-facing sync surface. */
export interface PeerSyncService {
    /** Refresh every peer whose next attempt is due at the injected clock. */
    refreshDue(): Promise<void>;
    /** Refresh one peer now; in-flight refreshes coalesce per peer. */
    refreshPeer(peerId: string): Promise<void>;
    /** Next scheduled attempt for a peer record at `now` (exported view for backoff proofs). */
    nextDueAt(peer: PeerRecord, now?: number): number;
    /** True while any refresh is running for the peer. */
    inFlight(peerId: string): boolean;
}

/** Backoff delay before the next attempt: 60 s · 2^failures, capped at ten minutes. */
export function peerBackoffMs(consecutiveFailures: number): number {
    const exponent = Math.max(0, Math.min(consecutiveFailures, 8));
    return Math.min(PEER_SYNC_INTERVAL_MS * 2 ** exponent, PEER_SYNC_MAX_BACKOFF_MS);
}

/** Next due instant for one peer, 0 when it has never been attempted. */
export function peerNextDueAt(peer: PeerRecord, now = Date.now()): number {
    const lastAttempt = peer.sync?.lastAttemptAt === undefined ? NaN : Date.parse(peer.sync.lastAttemptAt);
    if (!Number.isFinite(lastAttempt)) return now;
    return lastAttempt + peerBackoffMs(peer.sync?.consecutiveFailures ?? 0);
}

function authority(host: string, port: number): string {
    const trimmed = host.trim();
    const bracketed = trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
    return `${bracketed}:${port}`;
}

function isoNow(now: () => number): string {
    return new Date(now()).toISOString();
}

function normalizeProjectRows(raw: unknown): Array<Record<string, unknown>> {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((row) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) return [];
        const value = row as Record<string, unknown>;
        if (typeof value.name !== 'string' || typeof value.prefix !== 'string') return [];
        return [
            {
                name: value.name,
                prefix: value.prefix,
                ...(typeof value.description === 'string' ? { description: value.description } : {}),
                state: typeof value.state === 'string' ? value.state : 'stopped',
            },
        ];
    });
}

function normalizeMemberRows(raw: unknown): Array<Record<string, unknown>> {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((row) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) return [];
        const value = row as Record<string, unknown>;
        if (typeof value.id !== 'string' || typeof value.agent !== 'string') return [];
        return [
            {
                id: value.id,
                agent: value.agent,
                capabilities: Array.isArray(value.capabilities)
                    ? value.capabilities.filter((item): item is string => typeof item === 'string')
                    : [],
                state: typeof value.state === 'string' ? value.state : 'declared',
                ...(typeof value.project === 'string' ? { project: value.project } : {}),
            },
        ];
    });
}

function mergeProjects(
    previous: Array<Record<string, unknown>>,
    incoming: Array<Record<string, unknown>>,
    at: number,
): Array<Record<string, unknown>> {
    const key = (row: Record<string, unknown>) => `${String(row.prefix)}|${String(row.name)}`;
    const present = new Set(incoming.map(key));
    const merged: Array<Record<string, unknown>> = incoming.map((row) => {
        const { missingSince: _drop, ...clean } = row;
        return clean;
    });
    for (const row of previous) {
        if (present.has(key(row))) continue;
        const missingSince =
            typeof row.missingSince === 'string' && Number.isFinite(Date.parse(row.missingSince))
                ? row.missingSince
                : new Date(at).toISOString();
        const age = at - Date.parse(missingSince);
        if (age >= PEER_MISSING_RETENTION_MS) continue;
        merged.push({ ...row, missingSince });
    }
    return merged;
}

function mergeMembers(
    previous: Array<Record<string, unknown>>,
    incoming: Array<Record<string, unknown>>,
    at: number,
): Array<Record<string, unknown>> {
    const key = (row: Record<string, unknown>) => String(row.id);
    const present = new Set(incoming.map(key));
    const merged: Array<Record<string, unknown>> = incoming.map((row) => {
        const { missingSince: _drop, ...clean } = row;
        return clean;
    });
    for (const row of previous) {
        if (present.has(key(row))) continue;
        const missingSince =
            typeof row.missingSince === 'string' && Number.isFinite(Date.parse(row.missingSince))
                ? row.missingSince
                : new Date(at).toISOString();
        const age = at - Date.parse(missingSince);
        if (age >= PEER_MISSING_RETENTION_MS) continue;
        merged.push({ ...row, missingSince });
    }
    return merged;
}

/** Create the gateway-owned sync service over the shared peer store. */
export function createPeerSyncService(deps: PeerSyncDeps): PeerSyncService {
    const now = deps.now ?? Date.now;
    const timeoutMs = deps.timeoutMs ?? PEER_SYNC_TIMEOUT_MS;
    const inFlightByPeer = new Map<string, Promise<void>>();

    function nextDueAt(peer: PeerRecord, at = now()): number {
        return peerNextDueAt(peer, at);
    }

    function markFailure(peerId: string, token: string, reason: string): void {
        let store: ReturnType<typeof readPeersFile>;
        try {
            store = readPeersFile(deps.env);
        } catch {
            return;
        }
        const peer = store.peers.find((entry) => entry.id === peerId);
        if (peer === undefined || peer.outboundToken !== token) return;
        const previous = peer.sync;
        const failures = (previous?.consecutiveFailures ?? 0) + 1;
        const at = isoNow(now);
        const sync: PeerSyncState = {
            ...(previous?.lastSuccessAt === undefined ? {} : { lastSuccessAt: previous.lastSuccessAt }),
            lastAttemptAt: at,
            consecutiveFailures: failures,
            available: false,
        };
        peer.sync = sync;
        try {
            writePeersFile(deps.env, store);
        } catch {
            // Store write failures leave the prior snapshot; the next refresh retries.
        }
        deps.onEvent?.({ peerId, outcome: 'failed', reason });
    }

    function markSuccess(peerId: string, token: string, payload: unknown): void {
        let store: ReturnType<typeof readPeersFile>;
        try {
            store = readPeersFile(deps.env);
        } catch {
            return;
        }
        const peer = store.peers.find((entry) => entry.id === peerId);
        if (peer === undefined || peer.outboundToken !== token) return;
        const raw = payload as { projects?: unknown; members?: unknown };
        const incomingProjects = normalizeProjectRows(raw?.projects);
        const incomingMembers = normalizeMemberRows(raw?.members);
        const at = now();
        const previous = peer.inventory ?? { projects: [], members: [] };
        const projects = mergeProjects(
            previous.projects as unknown as Array<Record<string, unknown>>,
            incomingProjects,
            at,
        );
        const members = mergeMembers(
            previous.members as unknown as Array<Record<string, unknown>>,
            incomingMembers,
            at,
        );
        peer.inventory = {
            projects: projects as unknown as NonNullable<PeerRecord['inventory']>['projects'],
            members: members as unknown as NonNullable<PeerRecord['inventory']>['members'],
        } as NonNullable<PeerRecord['inventory']>;
        peer.sync = {
            lastAttemptAt: new Date(at).toISOString(),
            lastSuccessAt: new Date(at).toISOString(),
            consecutiveFailures: 0,
            available: true,
        } satisfies PeerSyncState;
        try {
            writePeersFile(deps.env, store);
        } catch {
            // Leave the previous persisted snapshot on a failed write; next tick retries.
            return;
        }
        deps.onEvent?.({ peerId, outcome: 'ok' });
    }

    async function runRefresh(peerId: string): Promise<void> {
        let store: ReturnType<typeof readPeersFile>;
        try {
            store = readPeersFile(deps.env);
        } catch {
            return;
        }
        const peer = store.peers.find((entry) => entry.id === peerId);
        if (peer === undefined) return;
        const token = peer.outboundToken;
        const url = `https://${authority(peer.host, peer.port)}/api/peers/inventory`;
        try {
            const response = await pinnedFetch(
                peer.certificate,
                url,
                {
                    method: 'GET',
                    headers: { authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(timeoutMs),
                },
                deps.fetchImpl ?? fetch,
            );
            if (!response.ok) {
                await response.body?.cancel().catch(() => {});
                markFailure(peerId, token, `http_${response.status}`);
                return;
            }
            let payload: unknown;
            try {
                payload = await response.json();
            } catch {
                markFailure(peerId, token, 'malformed_response');
                return;
            }
            if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
                markFailure(peerId, token, 'malformed_response');
                return;
            }
            markSuccess(peerId, token, payload);
        } catch (error) {
            const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable';
            markFailure(peerId, token, reason);
        }
    }

    function refreshPeer(peerId: string): Promise<void> {
        const running = inFlightByPeer.get(peerId);
        if (running !== undefined) return running;
        const run = runRefresh(peerId).finally(() => {
            if (inFlightByPeer.get(peerId) === run) inFlightByPeer.delete(peerId);
        });
        inFlightByPeer.set(peerId, run);
        return run;
    }

    async function refreshDue(): Promise<void> {
        let store: ReturnType<typeof readPeersFile>;
        try {
            store = readPeersFile(deps.env);
        } catch {
            return;
        }
        const at = now();
        const due = store.peers.filter(
            (peer) => inFlightByPeer.get(peer.id) === undefined && nextDueAt(peer, at) <= at,
        );
        await Promise.allSettled(due.map((peer) => refreshPeer(peer.id)));
    }

    return {
        refreshDue,
        refreshPeer,
        nextDueAt,
        inFlight: (peerId) => inFlightByPeer.get(peerId) !== undefined,
    };
}
