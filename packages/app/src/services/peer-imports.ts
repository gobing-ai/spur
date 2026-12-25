import { type ProjectEntry, resolveProjectPrefix, slugifyProjectName } from '@gobing-ai/spur-config/loader';
import type { CallerScope } from './caller-registry';
import { emptyPeersFile, readPeersFile } from './peer-store';
import { PEER_MISSING_RETENTION_MS } from './peer-sync';

/**
 * Gateway-owned imported projection (G93 1709, design §3.3).
 *
 * The peer store holds each peer's last authoritative public inventory. This module turns it into
 * typed imported projects/members for the CLI list, Board project switcher and the gateway router.
 * It never writes `projects.json` and never exposes peer paths, configuration or credentials.
 */

/** Why an imported row cannot be used right now. */
export type ImportedUnavailableReason = 'peer-unavailable' | 'entry-missing' | 'alias-ambiguous';

/** One imported project projected from a peer's authoritative inventory. */
export interface ImportedProjectRow {
    peerId: string;
    peerName: string;
    /** The project's own prefix on the peer, e.g. `/alpha`. */
    sourcePrefix: string;
    sourceName: string;
    /** Deterministic display alias `<peer name>-<prefix>` (no leading slash). */
    alias: string;
    /** Deterministic local gateway route prefix (`/peer-prefix`). */
    prefix: string;
    description?: string;
    state: string;
    available: boolean;
    unavailableReason?: ImportedUnavailableReason;
    missingSince?: string;
}

/** One imported fleet member projected from a peer's inventory. */
export interface ImportedMemberRow {
    peerId: string;
    peerName: string;
    projectPrefix: string;
    instanceId: string;
    agent: string;
    capabilities: string[];
    state: string;
    available: boolean;
    unavailableReason?: ImportedUnavailableReason;
    missingSince?: string;
}

/** Typed imported read model merged at listing and routing seams. */
export interface ImportedProjection {
    projects: ImportedProjectRow[];
    members: ImportedMemberRow[];
}

function prefixSlug(sourcePrefix: string): string {
    const trimmed = sourcePrefix.trim().replace(/^\/+/, '').replace(/\/+$/, '');
    return slugifyProjectName(trimmed === '' ? 'project' : trimmed);
}

/** Deterministic gateway route prefix for one peer project: `/peer-name-prefix`. */
export function importedProjectRoutePrefix(peerName: string, sourcePrefix: string): string {
    return `/${peerSlug(peerName)}-${prefixSlug(sourcePrefix)}`;
}

/** Deterministic display alias `<peer name>-<prefix>` shown by listings and the switcher. */
export function importedProjectAlias(peerName: string, sourcePrefix: string): string {
    const source = sourcePrefix.trim().replace(/^\/+/, '').replace(/\/+$/, '');
    return `${peerName.trim()}-${source === '' ? 'project' : source}`;
}

function peerSlug(peerName: string): string {
    return slugifyProjectName(peerName.trim() === '' ? 'peer' : peerName.trim());
}

function isoAgeMs(value: string | undefined, now: number): number | null {
    if (value === undefined) return null;
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return null;
    return now - parsed;
}

/** Build the typed imported projection from the peer store; malformed stores fail closed as empty. */
export function readImportedProjection(
    env: Record<string, string | undefined>,
    options: { now?: number } = {},
): ImportedProjection {
    let store = emptyPeersFile();
    try {
        store = readPeersFile(env);
    } catch {
        return { projects: [], members: [] };
    }
    const now = options.now ?? Date.now();
    const projects: ImportedProjectRow[] = [];
    const members: ImportedMemberRow[] = [];
    for (const peer of store.peers) {
        const peerAvailable = peer.sync?.available !== false;
        const inventory = peer.inventory ?? { projects: [], members: [] };
        const seenProjects = new Set<string>();
        for (const row of inventory.projects ?? []) {
            if (typeof row?.prefix !== 'string' || typeof row?.name !== 'string') continue;
            const sourcePrefix = row.prefix.trim().startsWith('/') ? row.prefix.trim() : `/${row.prefix.trim()}`;
            if (sourcePrefix === '/') continue;
            const age = isoAgeMs(row.missingSince, now);
            if (age !== null && age >= PEER_MISSING_RETENTION_MS) continue;
            seenProjects.add(sourcePrefix);
            const missing = row.missingSince !== undefined;
            const available = peerAvailable && !missing;
            projects.push({
                peerId: peer.id,
                peerName: peer.name,
                sourcePrefix,
                sourceName: row.name,
                alias: importedProjectAlias(peer.name, sourcePrefix),
                prefix: importedProjectRoutePrefix(peer.name, sourcePrefix),
                ...(typeof row.description === 'string' && row.description !== ''
                    ? { description: row.description }
                    : {}),
                state: typeof row.state === 'string' ? row.state : 'stopped',
                available,
                ...(!available ? { unavailableReason: peerAvailable ? 'entry-missing' : 'peer-unavailable' } : {}),
                ...(row.missingSince === undefined ? {} : { missingSince: row.missingSince }),
            });
        }
        // A member whose owning project is not in the snapshot still projects, unavailable if its
        // known project prefix is absent from the current public rows.
        for (const member of inventory.members ?? []) {
            if (typeof member?.id !== 'string' || typeof member?.agent !== 'string') continue;
            const projectPrefix =
                typeof member.project === 'string' && member.project.trim() !== ''
                    ? member.project.trim().startsWith('/')
                        ? member.project.trim()
                        : `/${member.project.trim()}`
                    : '';
            const age = isoAgeMs(member.missingSince, now);
            if (age !== null && age >= PEER_MISSING_RETENTION_MS) continue;
            const projectKnown = projectPrefix === '' || seenProjects.has(projectPrefix);
            const missing = member.missingSince !== undefined;
            const available = peerAvailable && !missing && projectKnown;
            members.push({
                peerId: peer.id,
                peerName: peer.name,
                projectPrefix,
                instanceId: member.id,
                agent: member.agent,
                capabilities: Array.isArray(member.capabilities)
                    ? member.capabilities.filter((item): item is string => typeof item === 'string')
                    : [],
                state: typeof member.state === 'string' ? member.state : 'declared',
                available,
                ...(!available
                    ? {
                          unavailableReason: !peerAvailable
                              ? 'peer-unavailable'
                              : missing
                                ? 'entry-missing'
                                : 'entry-missing',
                      }
                    : {}),
                ...(member.missingSince === undefined ? {} : { missingSince: member.missingSince }),
            });
        }
    }

    // Two imported rows resolving to the same route prefix (same peer name + prefix) are ambiguous:
    // refuse to route arbitrarily until the operator disambiguates by re-pairing with a distinct name.
    const byPrefix = new Map<string, ImportedProjectRow[]>();
    for (const row of projects) {
        byPrefix.set(row.prefix, [...(byPrefix.get(row.prefix) ?? []), row]);
    }
    const ambiguousPrefixes = new Set<string>();
    for (const [prefix, rows] of byPrefix) {
        if (rows.length < 2) continue;
        ambiguousPrefixes.add(prefix);
        for (const row of rows) {
            row.available = false;
            row.unavailableReason = 'alias-ambiguous';
        }
    }
    for (const member of members) {
        const project = projects.find(
            (row) => row.peerId === member.peerId && row.sourcePrefix === member.projectPrefix,
        );
        if (project !== undefined && !project.available) {
            member.available = false;
            member.unavailableReason = project.unavailableReason;
        }
        const prefix = importedProjectRoutePrefix(member.peerName, member.projectPrefix);
        if (ambiguousPrefixes.has(prefix)) {
            member.available = false;
            member.unavailableReason = 'alias-ambiguous';
        }
    }
    return { projects, members };
}

/**
 * Drop imported rows a hand-written local registry entry overrides: the local declaration wins a
 * route-prefix or alias/name conflict, and is never replaced by a peer's project.
 */
export function resolveImportedAgainstLocal(
    imported: readonly ImportedProjectRow[],
    localEntries: readonly ProjectEntry[],
): ImportedProjectRow[] {
    const localPrefixes = new Set<string>();
    const localNames = new Set<string>();
    for (const entry of localEntries) {
        const prefix = resolveProjectPrefix(entry);
        if (prefix !== null) localPrefixes.add(prefix.toLowerCase());
        localNames.add(entry.name.trim().toLowerCase());
    }
    return imported.filter(
        (row) => !localPrefixes.has(row.prefix.toLowerCase()) && !localNames.has(row.alias.toLowerCase()),
    );
}

/** Drop imported members whose owning project route a hand-written local entry overrides. */
export function resolveImportedMembersAgainstLocal(
    imported: readonly ImportedMemberRow[],
    localEntries: readonly ProjectEntry[],
): ImportedMemberRow[] {
    const localPrefixes = new Set<string>();
    const localNames = new Set<string>();
    for (const entry of localEntries) {
        const prefix = resolveProjectPrefix(entry);
        if (prefix !== null) localPrefixes.add(prefix.toLowerCase());
        localNames.add(entry.name.trim().toLowerCase());
    }
    return imported.filter((member) => {
        const prefix = importedProjectRoutePrefix(member.peerName, member.projectPrefix);
        const alias = importedProjectAlias(member.peerName, member.projectPrefix);
        return !localPrefixes.has(prefix.toLowerCase()) && !localNames.has(alias.toLowerCase());
    });
}

/** A declared fleet member identity that wins a name conflict over an imported member (G93 1710 R3). */
export interface DeclaredMemberIdentity {
    instanceId: string;
    localId?: string;
}

/**
 * Merge imported members into the fleet roster (G93 1710 R1/R3): a declared id wins a conflict and
 * is never replaced, and two imported rows sharing an instance id are ambiguous and refuse dispatch.
 */
export function resolveImportedMembersForFleet(
    imported: readonly ImportedMemberRow[],
    declared: readonly DeclaredMemberIdentity[],
): ImportedMemberRow[] {
    const declaredIds = new Set<string>();
    for (const member of declared) {
        declaredIds.add(member.instanceId);
        if (member.localId !== undefined) declaredIds.add(member.localId);
    }
    const kept = imported.filter((row) => !declaredIds.has(row.instanceId)).map((row) => ({ ...row }));
    const byInstance = new Map<string, ImportedMemberRow[]>();
    for (const row of kept) byInstance.set(row.instanceId, [...(byInstance.get(row.instanceId) ?? []), row]);
    for (const rows of byInstance.values()) {
        if (rows.length < 2) continue;
        for (const row of rows) {
            row.available = false;
            row.unavailableReason = 'alias-ambiguous';
        }
    }
    return kept;
}

/** Why an imported member cannot be dispatched now, naming its peer (G93 1710 R4). */
export function importedMemberUnavailableReason(row: ImportedMemberRow): string {
    const peer = `peer "${row.peerName}"`;
    switch (row.unavailableReason) {
        case 'peer-unavailable':
            return `${peer} is unavailable for imported member "${row.instanceId}"; the gateway is retrying it (re-pair with \`spur projects pair --host ${row.peerName}\` if it stays down)`;
        case 'alias-ambiguous':
            return `imported member "${row.instanceId}" is ambiguous between peers; re-pair one peer with a distinct --name`;
        case 'entry-missing':
            return `${peer} no longer lists imported member "${row.instanceId}"; it stays unavailable until the peer reports it again or it is dropped after seven days`;
        default:
            return `imported member "${row.instanceId}" from ${peer} is unavailable`;
    }
}

/**
 * The path a project server will route on: Hono decodes the pathname once, so scope checks must see
 * `/%6dcp` as `/mcp`. Null for a malformed escape, which callers refuse instead of guessing.
 */
export function decodePeerRoute(rest: string): string | null {
    try {
        return decodeURI(rest);
    } catch {
        return null;
    }
}

/**
 * End a proxied event stream once its opening credential stops being valid. The project server only
 * sees the gateway's own credential on a peer hop, so its keepalive check cannot notice; checking
 * before each chunk (keepalives included) bounds the delay to one keepalive interval.
 */
export function guardEventStream(response: Response, stillAuthorized: () => boolean): Response {
    if (response.body === null || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
        return response;
    }
    const guarded = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                if (stillAuthorized()) controller.enqueue(chunk);
                else controller.terminate();
            },
        }),
    );
    return new Response(guarded, response);
}

/** Route scope a paired peer must hold to serve one decoded project path under its prefix. */
export function peerRouteScope(rest: string): CallerScope {
    if (rest === '/mcp' || rest.startsWith('/mcp/')) return 'mcp:read';
    if (rest === '/a2a' || rest.startsWith('/a2a/')) return 'a2a:send';
    return 'api';
}
