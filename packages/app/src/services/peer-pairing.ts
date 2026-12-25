import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hostname } from 'node:os';
import {
    type CallerPrincipal,
    type CallerScope,
    callerRegistryPath,
    hasCallerScope,
    isPeerCallerId,
    PEER_CALLER_PREFIX,
    peerCallerGeneration,
    resolveCallerToken,
    revokePeerCaller,
    stagePeerCallerGeneration,
    upsertPeerCaller,
} from './caller-registry';
import {
    buildInviteCode,
    certificateFingerprint,
    ensurePeerCertificate,
    generateInviteSecret,
    type PeerCertificate,
    PeerCertificateMismatchError,
    PeerUnreachableError,
    parseInviteCode,
    pinnedFetch,
    readPeerCertificate,
} from './peer-certificate';
import { guardEventStream } from './peer-imports';
import {
    emptyPeersFile,
    type PeerInventory,
    type PeerRecord,
    PeerStoreError,
    type PeersFile,
    readPeersFile,
    writePeersFile,
} from './peer-store';

/**
 * Gateway-owned machine pairing service (G93 1707, design §3.2).
 *
 * Sole writer of `~/.config/spur/peers.json`: invite lifecycle (10 minutes, one success, five
 * attempts, identical refusals), the pinned TLS exchange with staged pending credentials, the
 * read-only dry run, and reverse reachability reporting. Pending credentials live only in the
 * private pending record and never authorize a peer route until the exchange commits; a retry
 * reconciles the same pending exchange or lets it expire. No distributed atomic commit is assumed.
 */

/** Peer listener exchange route (public; staged, pinned TLS only). */
export const PEER_EXCHANGE_PATH = '/api/peers/exchange';
/** Peer listener reverse-reachability route (peer credential required). */
export const PEER_VERIFY_PATH = '/api/peers/verify';
/** Peer listener read-only inventory route (peer credential with mcp:read). */
export const PEER_INVENTORY_PATH = '/api/peers/inventory';
/** Local plain gateway route the CLI submits `projects pair --host` to. */
export const PEER_LOCAL_PAIR_PATH = '/api/peers';
/** Local plain gateway route the CLI submits `projects pair --invite` to. */
export const PEER_LOCAL_INVITE_PATH = '/api/peers/invite';
/** Local plain gateway and peer listener route for unpair (1708 R5). */
export const PEER_UNPAIR_PATH = '/api/peers/unpair';

/** Invite lifetime: ten minutes (design §3.2, R1). */
export const INVITE_TTL_MS = 10 * 60_000;
/** Total attempts any invite tolerates (design §3.2, R1). */
export const INVITE_MAX_ATTEMPTS = 5;
/** Pending exchange (and committed reconcile marker) lifetime. */
export const PENDING_TTL_MS = 10 * 60_000;
/** Peer generations rotate within 30 days of expiry (1708 R4). */
export const ROTATION_WINDOW_MS = 30 * 86_400_000;
/** Lifetime of a replacement peer generation. */
export const PEER_GENERATION_TTL_MS = 90 * 86_400_000;
const PEER_ROTATION_TIMEOUT_MS = 5_000;
const PEER_UNPAIR_TIMEOUT_MS = 5_000;
/** A firewalled requester drops the reverse dial silently; one-way must not wait for the OS connect timeout. */
const PEER_REVERSE_DIAL_TIMEOUT_MS = 5_000;
const ROTATION_TOKEN_MAX_LENGTH = 512;

/** Default scopes each side issues the other (R3). */
export const PEER_DEFAULT_SCOPES: readonly CallerScope[] = ['a2a:send', 'mcp:read'];
/** Scopes a peer credential may ever hold (worker stays a local pull-lane binding). */
export const PEER_ALLOWED_SCOPES: readonly CallerScope[] = ['mcp:read', 'mcp:write', 'a2a:send', 'api'];

/** Every invite refusal is byte-identical (R1): wrong, used, expired or exhausted. */
export class InviteRefusalError extends Error {
    override name = 'InviteRefusalError';
    constructor() {
        super('invite code refused');
    }
}

/** A typed pairing failure with its HTTP status and sanitized message. */
export class PeerPairError extends Error {
    override name = 'PeerPairError';
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
    }
}

/** One in-memory invite (a gateway restart cancels invites, design §3.2). */
interface InviteRecord {
    id: string;
    secret: string;
    scopes: CallerScope[];
    expiresAt: number;
    attempts: number;
    state: 'open' | 'claimed';
    pendingId?: string;
}

/** Result of `spur projects pair --invite` / POST /api/peers/invite. */
export interface InviteView {
    code: string;
    scopes: CallerScope[];
    expiresAt: string;
}

/** Sanitized pairing summary: never carries a token. */
export interface PeerPairSummary {
    id: string;
    name: string;
    host: string;
    port: number;
    scopes: CallerScope[];
    status: 'planned' | 'active' | 'one-way';
    inventory: PeerInventory;
}

/** Result of a pair request (dry run or committed). */
export interface PeerPairResult {
    dryRun: boolean;
    peer: PeerPairSummary;
    reverseReachable?: boolean;
    consumed: boolean;
    stored: boolean;
}

/** Result of `spur projects unpair --host <h> [--json]` (1708 R5). */
export interface PeerUnpairResult {
    ok: true;
    status: 'unpaired' | 'not-paired';
    host: string;
    localRevoked: boolean;
    removed: boolean;
    remoteNotified: boolean;
    peer?: { id: string; name: string; host: string; port: number };
    /** Actionable command to run on the peer when it could not be notified (never credentials). */
    remoteCleanupCommand?: string;
    remoteError?: string;
}

/** Input for the gateway pairing dial. */
export interface PeerPairInput {
    host: string;
    port?: number;
    code: string;
    scopes?: readonly string[];
    name?: string;
    dryRun?: boolean;
}

/** What the pairing service needs from its host (gateway listener, inventory, clock). */
export interface PeerServiceDeps {
    env: Record<string, string | undefined>;
    /** Fallback peer listener port (the gateway port) when `server.gateway.peerPort` is unset. */
    gatewayPort: number;
    /** Configured `server.gateway.peerPort`, when set. */
    peerPort?: number;
    now?: () => number;
    opensslPath?: string;
    registryPath?: string;
    machineName?: () => string;
    inventory: () => Promise<PeerInventory>;
    /** G93 1709: true when a pathname names one of this machine's local project prefixes. */
    ownsProjectPath?: (pathname: string) => Promise<boolean>;
    /** G93 1709: peer-listener project route proxy (one hop, peer-credentialed only). */
    proxyProject?: (req: Request, principal: CallerPrincipal) => Promise<Response>;
    /** Listener lifecycle hook: the gateway opens/closes the TLS listener after every change. */
    onListenerChange?: () => void;
}

/** The pairing service surface used by the gateway routes, the peer listener and tests. */
export interface PeerService {
    createInvite(input: { scopes?: readonly string[] }): InviteView;
    pair(input: PeerPairInput): Promise<PeerPairResult>;
    /** Local gateway route handler (after `/api/*` authorization). */
    handleLocalRequest(req: Request): Promise<Response>;
    /** Peer listener route handler (TLS listener, public exchange + peer-credentialed routes). */
    handlePeerRequest(req: Request, context?: { remoteAddress?: string }): Promise<Response>;
    /** True while an invite, a pending exchange or a peer needs the TLS listener. */
    listenerNeeded(): boolean;
    /** Reap expired invites and pending exchanges; returns whether anything changed. */
    reap(): boolean;
    /** Stage and deliver overlapping peer token generations due within 30 days of expiry. */
    refreshRotations(): Promise<void>;
    /** Revoke local peer credentials first, remove the peer record, then tell the peer when reachable. */
    unpair(input: { host: string }): Promise<PeerUnpairResult>;
    /** Configured listener port (peerPort when set, else the gateway port). */
    listenerPort(): number;
    /** Active peer metadata for later sync/routing tasks (never exported to CLI output). */
    activePeers(): PeerRecord[];
    localCertificate(): PeerCertificate;
}

/** Validate requested peer scopes; anything outside the peer scope vocabulary is a usage error. */
export function validatePeerScopes(scopes: readonly string[] | undefined): CallerScope[] {
    const requested = scopes === undefined || scopes.length === 0 ? [...PEER_DEFAULT_SCOPES] : scopes;
    const out: CallerScope[] = [];
    for (const scope of requested) {
        if (!(PEER_ALLOWED_SCOPES as readonly string[]).includes(scope)) {
            throw new PeerPairError(
                400,
                'INVALID_SCOPE',
                `unknown peer scope "${scope}" — accepted scopes: ${PEER_ALLOWED_SCOPES.join(', ')}`,
            );
        }
        if (!out.includes(scope as CallerScope)) out.push(scope as CallerScope);
    }
    return out;
}

function sameSecret(a: string, b: string): boolean {
    const left = Buffer.from(a, 'utf8');
    const right = Buffer.from(b, 'utf8');
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

function peerAuthority(host: string, port: number): string {
    const trimmed = host.trim();
    const authority = trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
    return `${authority}:${port}`;
}

function mintToken(): string {
    return randomBytes(32).toString('hex');
}

function tokenDigest(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

function shellQuote(value: string): string {
    return /^[A-Za-z0-9._:-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

function mintPendingId(): string {
    return randomBytes(16).toString('hex');
}

/** Validate a peer host or address before any spawn or network use (no option-shaped hosts). */
export function validatePeerHost(host: unknown): string {
    if (typeof host !== 'string' || host.trim() === '') {
        throw new PeerPairError(400, 'INVALID_HOST', 'a peer host is required');
    }
    const trimmed = host.trim();
    if (/[\s/?#@]/.test(trimmed) || trimmed.startsWith('-')) {
        throw new PeerPairError(400, 'INVALID_HOST', `invalid peer host "${trimmed}"`);
    }
    return trimmed;
}

function validatePort(port: unknown): number {
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new PeerPairError(400, 'INVALID_PORT', `invalid peer port "${String(port)}" — expected 1-65535`);
    }
    return port;
}

function parseInventory(value: unknown): PeerInventory {
    if (value === null || typeof value !== 'object') {
        throw new PeerPairError(502, 'BAD_PEER_RESPONSE', 'the peer answered with an invalid inventory');
    }
    const raw = value as { projects?: unknown; members?: unknown };
    if (!Array.isArray(raw.projects) || !Array.isArray(raw.members)) {
        throw new PeerPairError(502, 'BAD_PEER_RESPONSE', 'the peer answered with an invalid inventory');
    }
    return { projects: raw.projects as PeerInventory['projects'], members: raw.members as PeerInventory['members'] };
}

interface AcceptedPayload {
    phase: 'accepted';
    pendingId: string;
    identity: string;
    name: string;
    certificate: string;
    scopes: CallerScope[];
    token: string;
    inventory: PeerInventory;
}

interface CommittedPayload {
    phase: 'committed';
    identity: string;
    name: string;
    certificate: string;
    scopes: CallerScope[];
    token: string;
    inventory: PeerInventory;
}

interface DryPayload {
    phase: 'dry';
    identity: string;
    name: string;
    certificate: string;
    scopes: CallerScope[];
    inventory: PeerInventory;
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
    try {
        const parsed = (await req.json()) as unknown;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return parsed as Record<string, unknown>;
    } catch {
        return null;
    }
}

function refusalResponse(): Response {
    return Response.json(
        { error: { code: 'INVITE_REFUSED', message: 'invite code refused' } },
        { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="spur-peer"' } },
    );
}

function unauthorizedPeer(): Response {
    return Response.json(
        { error: { code: 'UNAUTHENTICATED', message: 'a peer credential is required' } },
        { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="spur-peer"' } },
    );
}

/** Map one typed pairing error to its sanitized HTTP response (never carries tokens). */
function errorResponse(error: unknown): Response {
    if (error instanceof InviteRefusalError) return refusalResponse();
    if (error instanceof PeerPairError) {
        return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    }
    if (error instanceof PeerCertificateMismatchError) {
        return Response.json({ error: { code: 'PEER_CERTIFICATE_MISMATCH', message: error.message } }, { status: 409 });
    }
    if (error instanceof PeerUnreachableError) {
        return Response.json({ error: { code: 'PEER_UNREACHABLE', message: error.message } }, { status: 502 });
    }
    if (error instanceof PeerStoreError) {
        return Response.json({ error: { code: 'PEER_STORE_UNREADABLE', message: error.message } }, { status: 500 });
    }
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: { code: 'PEER_PAIR_FAILED', message } }, { status: 500 });
}

/** Create the gateway-owned pairing service. */
export function createPeerService(deps: PeerServiceDeps): PeerService {
    const now = deps.now ?? Date.now;
    const localName = () => (deps.machineName ?? hostname)();
    const registryPath = () => deps.registryPath ?? callerRegistryPath(deps.env);
    const invites = new Map<string, InviteRecord>();
    let cachedCertificate: PeerCertificate | undefined;

    function localCertificate(): PeerCertificate {
        if (cachedCertificate === undefined) {
            cachedCertificate = ensurePeerCertificate(deps.env, {
                ...(deps.opensslPath === undefined ? {} : { opensslPath: deps.opensslPath }),
            });
        }
        return cachedCertificate;
    }

    function listenerPort(): number {
        return deps.peerPort ?? deps.gatewayPort;
    }

    function syncListener(): void {
        deps.onListenerChange?.();
    }

    function reap(): boolean {
        const at = now();
        let changed = false;
        for (const [id, invite] of invites) {
            if (invite.expiresAt <= at) {
                invites.delete(id);
                changed = true;
            }
        }
        let store: PeersFile;
        try {
            store = readPeersFile(deps.env);
        } catch {
            return changed;
        }
        const live = store.pending.filter((entry) => Date.parse(entry.expiresAt) > at);
        if (live.length !== store.pending.length) {
            store.pending = live;
            writePeersFile(deps.env, store);
            changed = true;
        }
        return changed;
    }

    function listenerNeeded(): boolean {
        reap();
        for (const invite of invites.values()) {
            if (invite.expiresAt > now()) return true;
        }
        try {
            const store = readPeersFile(deps.env);
            return store.peers.length > 0 || store.pending.length > 0;
        } catch {
            return false;
        }
    }

    /** Charge one refusal against every live invite; an exhausted invite is dropped (R1). */
    function recordRefusal(): void {
        for (const [id, invite] of invites) {
            invite.attempts += 1;
            if (invite.attempts >= INVITE_MAX_ATTEMPTS) invites.delete(id);
        }
    }

    function findInviteBySecret(secret: string): InviteRecord | null {
        for (const invite of invites.values()) {
            if (invite.expiresAt <= now()) continue;
            if (sameSecret(secret.toUpperCase(), invite.secret)) return invite;
        }
        return null;
    }

    function createInvite(input: { scopes?: readonly string[] }): InviteView {
        reap();
        const scopes = validatePeerScopes(input.scopes);
        const certificate = localCertificate();
        const secret = generateInviteSecret();
        const expiresAt = now() + INVITE_TTL_MS;
        const invite: InviteRecord = {
            id: mintPendingId(),
            secret,
            scopes,
            expiresAt,
            attempts: 0,
            state: 'open',
        };
        invites.set(invite.id, invite);
        try {
            syncListener();
        } catch (error) {
            invites.delete(invite.id);
            throw error;
        }
        return {
            code: buildInviteCode(certificate.fingerprint, secret),
            scopes,
            expiresAt: new Date(expiresAt).toISOString(),
        };
    }

    async function pinnedRequest(
        certPem: string,
        expectedFingerprint: string,
        host: string,
        port: number,
        url: string,
        init: RequestInit,
    ): Promise<Response> {
        try {
            return await pinnedFetch(certPem, url, init);
        } catch (error) {
            let presented: string | null = null;
            try {
                presented = certificateFingerprint(await readPeerCertificate(host, port));
            } catch {
                presented = null;
            }
            if (presented !== null && presented !== expectedFingerprint) throw new PeerCertificateMismatchError();
            throw new PeerUnreachableError(host, port, error instanceof Error ? error.message : String(error));
        }
    }

    async function parseRefusalOrThrow(response: Response): Promise<never> {
        let code: string | undefined;
        let message: string | undefined;
        try {
            const body = (await response.json()) as { error?: { code?: string; message?: string } };
            code = body.error?.code;
            message = body.error?.message;
        } catch {
            code = undefined;
        }
        if (code === 'INVITE_REFUSED' || response.status === 401) throw new InviteRefusalError();
        throw new PeerPairError(
            response.status >= 400 && response.status < 500 ? response.status : 502,
            code ?? 'BAD_PEER_RESPONSE',
            message ?? 'the peer refused the pairing request',
        );
    }

    async function pair(input: PeerPairInput): Promise<PeerPairResult> {
        const host = validatePeerHost(input.host);
        const port = validatePort(input.port ?? deps.gatewayPort);
        const requested = validatePeerScopes(input.scopes);
        const parsed = parseInviteCode(String(input.code ?? ''));
        // No network before validation (R2): a malformed code is the same refusal as any bad invite.
        if (parsed === null) throw new InviteRefusalError();
        const dryRun = input.dryRun === true;

        const presentedCert = await readPeerCertificate(host, port);
        if (certificateFingerprint(presentedCert) !== parsed.fingerprint) {
            throw new PeerCertificateMismatchError();
        }
        const exchangeUrl = `https://${peerAuthority(host, port)}${PEER_EXCHANGE_PATH}`;

        if (dryRun) {
            const response = await pinnedRequest(presentedCert, parsed.fingerprint, host, port, exchangeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ phase: 'exchange', dryRun: true, secret: parsed.secret, scopes: requested }),
            });
            if (!response.ok) return parseRefusalOrThrow(response);
            const payload = (await response.json()) as Partial<DryPayload>;
            if (payload.phase !== 'dry' || typeof payload.identity !== 'string') {
                throw new PeerPairError(502, 'BAD_PEER_RESPONSE', 'the peer answered with an invalid dry-run plan');
            }
            const scopes = parseGrantedScopes(payload.scopes);
            const inventory = parseInventory(payload.inventory);
            return {
                dryRun: true,
                consumed: false,
                stored: false,
                peer: {
                    id: payload.identity,
                    name: typeof payload.name === 'string' && payload.name !== '' ? payload.name : host,
                    host,
                    port,
                    scopes,
                    status: 'planned',
                    inventory,
                },
            };
        }

        const certificate = localCertificate();
        const inboundToken = mintToken();
        const response = await pinnedRequest(presentedCert, parsed.fingerprint, host, port, exchangeUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                phase: 'exchange',
                secret: parsed.secret,
                certificate: certificate.certPem,
                port: listenerPort(),
                name: localName(),
                scopes: requested,
                token: inboundToken,
            }),
        });
        if (!response.ok) return parseRefusalOrThrow(response);
        const accepted = (await response.json()) as Partial<AcceptedPayload>;
        if (
            accepted.phase !== 'accepted' ||
            typeof accepted.pendingId !== 'string' ||
            accepted.pendingId === '' ||
            typeof accepted.identity !== 'string' ||
            typeof accepted.certificate !== 'string' ||
            typeof accepted.token !== 'string' ||
            accepted.token === '' ||
            certificateFingerprint(accepted.certificate) !== parsed.fingerprint ||
            accepted.identity !== parsed.fingerprint
        ) {
            throw new PeerPairError(502, 'BAD_PEER_RESPONSE', 'the peer answered with an invalid exchange response');
        }
        const granted = parseGrantedScopes(accepted.scopes);
        const inventory = parseInventory(accepted.inventory);
        const peerName = typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim() : undefined;
        const displayName =
            peerName ?? (typeof accepted.name === 'string' && accepted.name !== '' ? accepted.name : host);
        const expiresAt = new Date(now() + PENDING_TTL_MS).toISOString();

        // Stage the pending exchange privately: no caller record exists yet, so B's inbound token
        // authorizes nothing until the exchange commits (Q&A 2026-12-24).
        const staged: PeersFile = readPeersFile(deps.env);
        staged.pending = staged.pending.filter(
            (entry) =>
                entry.id !== accepted.pendingId && !(entry.role === 'outbound' && entry.peerId === accepted.identity),
        );
        staged.pending.push({
            id: accepted.pendingId,
            role: 'outbound',
            peerId: accepted.identity,
            name: displayName,
            host,
            port,
            certificate: presentedCert,
            inboundToken,
            outboundToken: accepted.token,
            scopes: granted,
            inventory,
            expiresAt,
            state: 'pending',
        });
        writePeersFile(deps.env, staged);
        syncListener();

        const confirmResponse = await pinnedRequest(presentedCert, parsed.fingerprint, host, port, exchangeUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ phase: 'confirm', pendingId: accepted.pendingId }),
        });
        if (!confirmResponse.ok) {
            throw new PeerPairError(
                502,
                'PAIRING_INCOMPLETE',
                'pairing exchange is incomplete; access stays closed until the pending exchange expires or reconciles',
            );
        }
        const committed = (await confirmResponse.json()) as Partial<CommittedPayload>;
        if (
            committed.phase !== 'committed' ||
            typeof committed.token !== 'string' ||
            committed.token === '' ||
            typeof committed.identity !== 'string' ||
            committed.identity !== parsed.fingerprint
        ) {
            throw new PeerPairError(502, 'BAD_PEER_RESPONSE', 'the peer answered with an invalid commit response');
        }
        const outboundToken = committed.token;
        const committedInventory = parseInventory(committed.inventory);
        const committedScopes = parseGrantedScopes(committed.scopes);

        // Commit locally: activate the inbound peer caller and record the active peer atomically.
        // Both sides already persisted (B committed on confirm), so only now do tokens take effect.
        const commitStore: PeersFile = readPeersFile(deps.env);
        commitStore.pending = commitStore.pending.filter((entry) => entry.id !== accepted.pendingId);
        const record: PeerRecord = {
            id: accepted.identity,
            name: displayName,
            host,
            port,
            certificate: presentedCert,
            outboundToken,
            scopes: committedScopes,
            inventory: committedInventory,
            status: 'active',
            pairedAt: new Date(now()).toISOString(),
            sync: {
                lastAttemptAt: new Date(now()).toISOString(),
                lastSuccessAt: new Date(now()).toISOString(),
                consecutiveFailures: 0,
                available: true,
            },
        };
        commitStore.peers = commitStore.peers.filter((entry) => entry.id !== accepted.identity);
        commitStore.peers.push(record);
        upsertPeerCaller({
            peerId: accepted.identity,
            token: inboundToken,
            scopes: granted,
            now: now(),
            registryPath: registryPath(),
        });
        try {
            writePeersFile(deps.env, commitStore);
        } catch (error) {
            // Roll the staged caller back so an interrupted commit leaves access closed.
            try {
                revokePeerCaller(accepted.identity, { registryPath: registryPath() });
            } catch {
                // Best-effort rollback; the pending exchange still expires.
            }
            throw error;
        }
        syncListener();

        let reverseReachable = false;
        try {
            const verifyResponse = await pinnedRequest(
                presentedCert,
                parsed.fingerprint,
                host,
                port,
                `https://${peerAuthority(host, port)}${PEER_VERIFY_PATH}`,
                {
                    method: 'POST',
                    headers: { authorization: `Bearer ${outboundToken}` },
                },
            );
            if (verifyResponse.ok) {
                const body = (await verifyResponse.json()) as { reverseReachable?: unknown };
                reverseReachable = body.reverseReachable === true;
            }
        } catch {
            reverseReachable = false;
        }
        const status = reverseReachable ? 'active' : 'one-way';
        const verified: PeersFile = readPeersFile(deps.env);
        verified.peers = verified.peers.map((entry) => (entry.id === accepted.identity ? { ...entry, status } : entry));
        writePeersFile(deps.env, verified);

        return {
            dryRun: false,
            consumed: true,
            stored: true,
            reverseReachable,
            peer: {
                id: accepted.identity,
                name: displayName,
                host,
                port,
                scopes: committedScopes,
                status,
                inventory: committedInventory,
            },
        };
    }

    function parseGrantedScopes(value: unknown): CallerScope[] {
        if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== 'string')) {
            throw new PeerPairError(502, 'BAD_PEER_RESPONSE', 'the peer answered with invalid granted scopes');
        }
        return validatePeerScopes(value as string[]);
    }

    /** Compute the scopes granted to the initiator: requested scopes capped by the invite. */
    function grantScopes(invite: InviteRecord, requested: CallerScope[]): CallerScope[] {
        const granted = requested.filter((scope) => invite.scopes.includes(scope));
        if (granted.length === 0) {
            throw new PeerPairError(400, 'SCOPE_NOT_ALLOWED', 'none of the requested scopes are allowed by the invite');
        }
        return granted;
    }

    interface ExchangeContext {
        remoteAddress?: string;
    }

    async function handleExchange(body: Record<string, unknown>, context: ExchangeContext): Promise<Response> {
        const secretRaw = typeof body.secret === 'string' ? body.secret.trim().toUpperCase() : '';
        const dryRun = body.dryRun === true;
        if (secretRaw === '') throw new InviteRefusalError();

        // Read inventory before any state mutation, so an inventory failure consumes nothing.
        const inventory = await deps.inventory();
        const certificate = localCertificate();
        const identity = certificate.fingerprint;
        const requested = validatePeerScopes(Array.isArray(body.scopes) ? (body.scopes as string[]) : undefined);
        const at = now();

        if (dryRun) {
            const invite = findInviteBySecret(secretRaw);
            if (invite === null || invite.state !== 'open') {
                recordRefusal();
                throw new InviteRefusalError();
            }
            const scopes = grantScopes(invite, requested);
            const payload: DryPayload = {
                phase: 'dry',
                identity,
                name: localName(),
                certificate: certificate.certPem,
                scopes,
                inventory,
            };
            return Response.json(payload);
        }

        const peerCertificate = typeof body.certificate === 'string' ? body.certificate : '';
        if (peerCertificate === '') {
            throw new PeerPairError(400, 'INVALID_REQUEST', 'a peer certificate is required');
        }
        let peerId: string;
        try {
            peerId = certificateFingerprint(peerCertificate);
        } catch {
            throw new PeerPairError(400, 'INVALID_REQUEST', 'the peer certificate is invalid');
        }
        const peerPort = validatePort(body.port);
        const incomingToken = typeof body.token === 'string' ? body.token.trim() : '';
        if (incomingToken === '') throw new PeerPairError(400, 'INVALID_REQUEST', 'a peer token is required');
        const peerName = typeof body.name === 'string' && body.name.trim() !== '' ? body.name.trim() : undefined;

        const store = readPeersFile(deps.env);
        const invite = findInviteBySecret(secretRaw);
        if (invite === null) {
            recordRefusal();
            throw new InviteRefusalError();
        }
        if (invite.state === 'claimed') {
            const existing = store.pending.find((entry) => entry.id === invite.pendingId);
            // Reconcile only an exchange that has not committed yet; a committed invite is spent
            // (R1: the code works once, so a replay is refused identically to every other refusal).
            if (
                existing === undefined ||
                existing.state !== 'pending' ||
                existing.peerId !== peerId ||
                Date.parse(existing.expiresAt) <= at
            ) {
                recordRefusal();
                throw new InviteRefusalError();
            }
            // Adopt the retry's fresh outbound token and keep the issued token so both sides converge.
            existing.outboundToken = incomingToken;
            writePeersFile(deps.env, store);
            const payload: AcceptedPayload = {
                phase: 'accepted',
                pendingId: existing.id,
                identity,
                name: localName(),
                certificate: certificate.certPem,
                scopes: existing.scopes,
                token: existing.inboundToken,
                inventory: existing.inventory ?? inventory,
            };
            return Response.json(payload);
        }

        const scopes = grantScopes(invite, requested);
        const pendingId = mintPendingId();
        const issuedToken = mintToken();
        const host = context.remoteAddress?.trim() || 'unknown';
        const expiresAt = new Date(at + PENDING_TTL_MS).toISOString();
        store.pending = store.pending.filter((entry) => entry.id !== pendingId);
        store.pending.push({
            id: pendingId,
            role: 'inbound',
            peerId,
            name: peerName ?? `peer-${peerId.slice(0, 6)}`,
            host,
            port: peerPort,
            certificate: peerCertificate,
            inboundToken: issuedToken,
            outboundToken: incomingToken,
            scopes,
            inventory,
            expiresAt,
            state: 'pending',
            inviteId: invite.id,
        });
        writePeersFile(deps.env, store);
        invite.state = 'claimed';
        invite.pendingId = pendingId;
        const payload: AcceptedPayload = {
            phase: 'accepted',
            pendingId,
            identity,
            name: localName(),
            certificate: certificate.certPem,
            scopes,
            token: issuedToken,
            inventory,
        };
        return Response.json(payload);
    }

    /** Deliver a staged replacement token to the peer over its pinned TLS listener. */
    async function deliverRotation(
        target: { host: string; port: number; certificate: string; outboundToken: string },
        newToken: string,
    ): Promise<boolean> {
        try {
            const response = await pinnedRequest(
                target.certificate,
                certificateFingerprint(target.certificate),
                target.host,
                target.port,
                `https://${peerAuthority(target.host, target.port)}${PEER_EXCHANGE_PATH}`,
                {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        authorization: `Bearer ${target.outboundToken}`,
                    },
                    body: JSON.stringify({ phase: 'rotate', token: newToken }),
                    signal: AbortSignal.timeout(PEER_ROTATION_TIMEOUT_MS),
                },
            );
            const ok = response.ok;
            await response.body?.cancel().catch(() => {});
            return ok;
        } catch {
            return false;
        }
    }

    function clearRotationPending(peerId: string, token: string): void {
        const latest = readPeersFile(deps.env);
        const record = latest.peers.find((entry) => entry.id === peerId);
        if (record?.rotationPending === undefined || record.rotationPending.token !== token) return;
        delete record.rotationPending;
        writePeersFile(deps.env, latest);
    }

    async function refreshPeerRotation(peerId: string): Promise<void> {
        const at = now();
        const registry = registryPath();
        const store = readPeersFile(deps.env);
        const peer = store.peers.find((entry) => entry.id === peerId);
        if (peer === undefined) return;
        let caller = peerCallerGeneration(peerId, { registryPath: registry });
        // A revoked or absent peer caller is never resurrected by rotation.
        if (caller === null) return;
        const pendingRaw = peer.rotationPending;

        // Crash recovery: the private raw token is written before the registry digest.
        if (pendingRaw !== undefined && caller.pending === undefined) {
            if (tokenDigest(pendingRaw.token) === caller.tokenHash) {
                clearRotationPending(peerId, pendingRaw.token);
                return;
            }
            stagePeerCallerGeneration({
                peerId,
                newToken: pendingRaw.token,
                newExpiresAt: pendingRaw.expiresAt,
                now: at,
                registryPath: registry,
            });
            caller = peerCallerGeneration(peerId, { registryPath: registry });
            if (caller === null) return;
        }

        if (caller.pending !== undefined && pendingRaw !== undefined) {
            // Not yet acknowledged; retry delivery until the peer persists the replacement.
            if (await deliverRotation(peer, pendingRaw.token)) {
                clearRotationPending(peerId, pendingRaw.token);
            }
            return;
        }
        if (caller.pending !== undefined) return; // delivered; retires on first new-token use.

        const expires = Date.parse(caller.expiresAt);
        if (!Number.isFinite(expires)) return;
        if (expires - at > ROTATION_WINDOW_MS) return;

        const newToken = mintToken();
        const newExpiresAt = new Date(at + PEER_GENERATION_TTL_MS).toISOString();
        const stagedStore = readPeersFile(deps.env);
        const stagedPeer = stagedStore.peers.find((entry) => entry.id === peerId);
        if (stagedPeer === undefined) return;
        stagedPeer.rotationPending = { token: newToken, expiresAt: newExpiresAt };
        writePeersFile(deps.env, stagedStore);
        stagePeerCallerGeneration({
            peerId,
            newToken,
            newExpiresAt,
            now: at,
            registryPath: registry,
        });
        if (await deliverRotation(stagedPeer, newToken)) {
            clearRotationPending(peerId, newToken);
        }
    }

    let rotationInFlight: Promise<void> | undefined;
    function refreshRotations(): Promise<void> {
        if (rotationInFlight !== undefined) return rotationInFlight;
        const run = (async () => {
            try {
                let store: PeersFile;
                try {
                    store = readPeersFile(deps.env);
                } catch {
                    return;
                }
                for (const peer of store.peers) {
                    try {
                        await refreshPeerRotation(peer.id);
                    } catch {
                        // Per-peer failure stays contained; the next tick retries.
                    }
                }
            } finally {
                rotationInFlight = undefined;
            }
        })();
        rotationInFlight = run;
        return run;
    }

    async function handleRotate(req: Request, body: Record<string, unknown>): Promise<Response> {
        const auth = peerPrincipal(req);
        if ('response' in auth) return auth.response;
        const peerId = auth.principal.callerId.slice(PEER_CALLER_PREFIX.length);
        const raw = typeof body.token === 'string' ? body.token.trim() : '';
        const hasUnsafeChar = [...raw].some((char) => char.charCodeAt(0) < 0x21);
        if (raw === '' || raw.length > ROTATION_TOKEN_MAX_LENGTH || hasUnsafeChar) {
            throw new PeerPairError(400, 'INVALID_REQUEST', 'a replacement peer token is required');
        }
        const store = readPeersFile(deps.env);
        const peer = store.peers.find((entry) => entry.id === peerId);
        if (peer === undefined) {
            return Response.json({ error: { code: 'FORBIDDEN', message: 'unknown peer' } }, { status: 403 });
        }
        peer.outboundToken = raw;
        writePeersFile(deps.env, store);
        return Response.json({ phase: 'rotated', identity: localCertificate().fingerprint });
    }

    async function handlePeerUnpair(req: Request): Promise<Response> {
        const auth = peerPrincipal(req);
        if ('response' in auth) return auth.response;
        const peerId = auth.principal.callerId.slice(PEER_CALLER_PREFIX.length);
        revokePeerCaller(peerId, { registryPath: registryPath() });
        const store = readPeersFile(deps.env);
        const before = store.peers.length;
        store.peers = store.peers.filter((entry) => entry.id !== peerId);
        store.pending = store.pending.filter((entry) => entry.peerId !== peerId);
        writePeersFile(deps.env, store);
        syncListener();
        return Response.json({ ok: true, removed: store.peers.length !== before });
    }

    async function unpair(input: { host: string }): Promise<PeerUnpairResult> {
        const wanted = validatePeerHost(input.host);
        const store = readPeersFile(deps.env);
        const matches = store.peers.filter(
            (entry) =>
                entry.name === wanted ||
                entry.host === wanted ||
                peerAuthority(entry.host, entry.port) === wanted ||
                entry.id === wanted,
        );
        if (matches.length > 1) {
            const identities = matches
                .map((entry) => `${entry.name} (${peerAuthority(entry.host, entry.port)})`)
                .join(', ');
            throw new PeerPairError(
                409,
                'AMBIGUOUS_PEER',
                `"${wanted}" matches multiple paired peers: ${identities}; select one by name or address`,
            );
        }
        const peer = matches[0];
        if (peer === undefined) {
            return {
                ok: true,
                status: 'not-paired',
                host: wanted,
                localRevoked: false,
                removed: false,
                remoteNotified: false,
            };
        }
        // Revoke all local peer generations first, then remove inventory/state, then notify.
        revokePeerCaller(peer.id, { registryPath: registryPath() });
        const latest = readPeersFile(deps.env);
        latest.peers = latest.peers.filter((entry) => entry.id !== peer.id);
        latest.pending = latest.pending.filter((entry) => entry.peerId !== peer.id);
        writePeersFile(deps.env, latest);
        syncListener();

        let remoteNotified = false;
        let remoteError: string | undefined;
        try {
            const response = await pinnedRequest(
                peer.certificate,
                certificateFingerprint(peer.certificate),
                peer.host,
                peer.port,
                `https://${peerAuthority(peer.host, peer.port)}${PEER_UNPAIR_PATH}`,
                {
                    method: 'POST',
                    headers: { authorization: `Bearer ${peer.outboundToken}` },
                    signal: AbortSignal.timeout(PEER_UNPAIR_TIMEOUT_MS),
                },
            );
            remoteNotified = response.ok;
            if (!response.ok) remoteError = `the peer refused cleanup (HTTP ${response.status})`;
            await response.body?.cancel().catch(() => {});
        } catch (error) {
            remoteError = error instanceof Error ? error.message : String(error);
        }
        const base: PeerUnpairResult = {
            ok: true,
            status: 'unpaired',
            host: wanted,
            peer: { id: peer.id, name: peer.name, host: peer.host, port: peer.port },
            localRevoked: true,
            removed: true,
            remoteNotified,
        };
        if (remoteNotified) return base;
        return {
            ...base,
            ...(remoteError === undefined ? {} : { remoteError }),
            remoteCleanupCommand: `spur projects unpair --host ${shellQuote(localName())}`,
        };
    }

    function handleConfirm(body: Record<string, unknown>): Response {
        const pendingId = typeof body.pendingId === 'string' ? body.pendingId.trim() : '';
        if (pendingId === '') {
            throw new PeerPairError(400, 'INVALID_REQUEST', 'a pending exchange id is required');
        }
        const certificate = localCertificate();
        const store = readPeersFile(deps.env);
        const pending = store.pending.find((entry) => entry.id === pendingId);
        if (pending === undefined || Date.parse(pending.expiresAt) <= now()) {
            throw new PeerPairError(
                409,
                'PENDING_NOT_FOUND',
                'pairing exchange not found or expired; run spur projects pair again with a new invite',
            );
        }
        if (pending.state === 'committed') {
            const payload: CommittedPayload = {
                phase: 'committed',
                identity: certificate.fingerprint,
                name: localName(),
                certificate: certificate.certPem,
                scopes: pending.scopes,
                token: pending.inboundToken,
                inventory: pending.inventory ?? { projects: [], members: [] },
            };
            return Response.json(payload);
        }
        upsertPeerCaller({
            peerId: pending.peerId,
            token: pending.inboundToken,
            scopes: pending.scopes,
            now: now(),
            registryPath: registryPath(),
        });
        pending.state = 'committed';
        const record: PeerRecord = {
            id: pending.peerId,
            name: pending.name,
            host: pending.host,
            port: pending.port,
            certificate: pending.certificate,
            outboundToken: pending.outboundToken,
            scopes: pending.scopes,
            inventory: pending.inventory ?? { projects: [], members: [] },
            status: 'active',
            pairedAt: new Date(now()).toISOString(),
            sync: {
                lastAttemptAt: new Date(now()).toISOString(),
                lastSuccessAt: new Date(now()).toISOString(),
                consecutiveFailures: 0,
                available: true,
            },
        };
        store.peers = store.peers.filter((entry) => entry.id !== pending.peerId);
        store.peers.push(record);
        if (pending.inviteId !== undefined) {
            const invite = invites.get(pending.inviteId);
            if (invite !== undefined) {
                invite.state = 'claimed';
                invite.pendingId = pending.id;
            }
        }
        try {
            writePeersFile(deps.env, store);
        } catch (error) {
            try {
                revokePeerCaller(pending.peerId, { registryPath: registryPath() });
            } catch {
                // Best-effort rollback; a retry reconciles the pending exchange.
            }
            throw error;
        }
        const payload: CommittedPayload = {
            phase: 'committed',
            identity: certificate.fingerprint,
            name: localName(),
            certificate: certificate.certPem,
            scopes: pending.scopes,
            token: pending.inboundToken,
            inventory: pending.inventory ?? { projects: [], members: [] },
        };
        return Response.json(payload);
    }

    function peerPrincipal(req: Request): { principal: CallerPrincipal } | { response: Response } {
        const header = req.headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
        if (token === '') return { response: unauthorizedPeer() };
        const principal = resolveCallerToken(token, {
            registryPath: registryPath(),
            now: now(),
            allowPeer: true,
        });
        if (principal === null || !isPeerCallerId(principal.callerId)) {
            return { response: unauthorizedPeer() };
        }
        return { principal };
    }

    async function handleVerify(req: Request): Promise<Response> {
        const auth = peerPrincipal(req);
        if ('response' in auth) return auth.response;
        const { principal } = auth;
        if (principal.scopes.length === 0) {
            return Response.json(
                { error: { code: 'FORBIDDEN', message: 'peer credential lacks a matching allowed scope' } },
                { status: 403 },
            );
        }
        const peerId = principal.callerId.slice(PEER_CALLER_PREFIX.length);
        const store = readPeersFile(deps.env);
        const peer = store.peers.find((entry) => entry.id === peerId);
        if (peer === undefined) {
            return Response.json({ error: { code: 'FORBIDDEN', message: 'unknown peer' } }, { status: 403 });
        }
        let reverseReachable = false;
        try {
            const response = await pinnedFetch(
                peer.certificate,
                `https://${peerAuthority(peer.host, peer.port)}${PEER_INVENTORY_PATH}`,
                {
                    method: 'GET',
                    headers: { authorization: `Bearer ${peer.outboundToken}` },
                    signal: AbortSignal.timeout(PEER_REVERSE_DIAL_TIMEOUT_MS),
                },
            );
            // 200 is a full read; 403 is an authenticated peer principal denied only by scope,
            // which still proves the reverse connection (TLS, token, handler) works.
            reverseReachable = response.status === 200 || response.status === 403;
            await response.body?.cancel().catch(() => {});
        } catch {
            reverseReachable = false;
        }
        return Response.json({ ok: true, reverseReachable });
    }

    async function handleInventory(req: Request): Promise<Response> {
        const auth = peerPrincipal(req);
        if ('response' in auth) return auth.response;
        if (!hasCallerScope(auth.principal, 'mcp:read')) {
            return Response.json(
                { error: { code: 'FORBIDDEN', message: 'peer credential lacks the required scope: mcp:read' } },
                { status: 403 },
            );
        }
        return Response.json(await deps.inventory());
    }

    async function handlePeerRequest(req: Request, context: ExchangeContext = {}): Promise<Response> {
        const pathname = new URL(req.url).pathname;
        const method = req.method.toUpperCase();
        try {
            if (pathname === PEER_EXCHANGE_PATH) {
                if (method !== 'POST') return new Response('Method Not Allowed\n', { status: 405 });
                const body = await readJson(req);
                if (body === null) {
                    throw new PeerPairError(400, 'INVALID_REQUEST', 'a JSON request body is required');
                }
                if (body.phase === 'exchange') return await handleExchange(body, context);
                if (body.phase === 'confirm') return handleConfirm(body);
                if (body.phase === 'rotate') return await handleRotate(req, body);
                throw new PeerPairError(400, 'INVALID_REQUEST', 'unsupported exchange phase');
            }
            if (pathname === PEER_UNPAIR_PATH) {
                if (method !== 'POST') return new Response('Method Not Allowed\n', { status: 405 });
                return await handlePeerUnpair(req);
            }
            if (pathname === PEER_VERIFY_PATH) {
                if (method !== 'POST') return new Response('Method Not Allowed\n', { status: 405 });
                return await handleVerify(req);
            }
            if (pathname === PEER_INVENTORY_PATH) {
                if (method !== 'GET') return new Response('Method Not Allowed\n', { status: 405 });
                return await handleInventory(req);
            }
            // G93 1709: peer-credentialed project routes, proxied to this machine's local projects only.
            // Unknown paths stay an unauthenticated 404 (no Board assets or gateway root on this listener).
            if (deps.proxyProject !== undefined) {
                const owns = deps.ownsProjectPath === undefined ? false : await deps.ownsProjectPath(pathname);
                if (!owns) {
                    return new Response('Not Found\n', { status: 404, headers: { 'content-type': 'text/plain' } });
                }
                const auth = peerPrincipal(req);
                if ('response' in auth) return auth.response;
                return guardEventStream(
                    await deps.proxyProject(req, auth.principal),
                    () => !('response' in peerPrincipal(req)),
                );
            }
            return new Response('Not Found\n', { status: 404, headers: { 'content-type': 'text/plain' } });
        } catch (error) {
            return errorResponse(error);
        }
    }

    async function handleLocalRequest(req: Request): Promise<Response> {
        const pathname = new URL(req.url).pathname;
        const method = req.method.toUpperCase();
        try {
            if (method !== 'POST') return new Response('Method Not Allowed\n', { status: 405 });
            if (pathname === PEER_LOCAL_INVITE_PATH) {
                const body = (await readJson(req)) ?? {};
                const scopes =
                    body.scopes === undefined
                        ? undefined
                        : Array.isArray(body.scopes)
                          ? (body.scopes as string[])
                          : (() => {
                                throw new PeerPairError(400, 'INVALID_SCOPE', 'scopes must be an array');
                            })();
                const invite = createInvite(scopes === undefined ? {} : { scopes });
                return Response.json({ ok: true, invite });
            }
            if (pathname === PEER_LOCAL_PAIR_PATH) {
                const body = await readJson(req);
                if (body === null) {
                    throw new PeerPairError(400, 'INVALID_REQUEST', 'a JSON request body is required');
                }
                if (body.scopes !== undefined && !Array.isArray(body.scopes)) {
                    throw new PeerPairError(400, 'INVALID_SCOPE', 'scopes must be an array');
                }
                if (body.port !== undefined && typeof body.port !== 'number') {
                    throw new PeerPairError(400, 'INVALID_PORT', 'port must be a number');
                }
                const input: PeerPairInput = {
                    host: typeof body.host === 'string' ? body.host : '',
                    code: typeof body.code === 'string' ? body.code : '',
                    ...(body.port === undefined ? {} : { port: body.port }),
                    ...(body.scopes === undefined ? {} : { scopes: body.scopes as string[] }),
                    ...(typeof body.name === 'string' ? { name: body.name } : {}),
                    ...(body.dryRun === undefined ? {} : { dryRun: body.dryRun === true }),
                };
                const result = await pair(input);
                return Response.json({ ok: true, ...result });
            }
            if (pathname === PEER_UNPAIR_PATH) {
                const body = await readJson(req);
                if (body === null || typeof body.host !== 'string') {
                    throw new PeerPairError(400, 'INVALID_REQUEST', 'a paired peer name or address is required');
                }
                return Response.json(await unpair({ host: body.host }));
            }
            return new Response('Not Found\n', { status: 404 });
        } catch (error) {
            return errorResponse(error);
        }
    }

    return {
        createInvite,
        pair,
        handleLocalRequest,
        handlePeerRequest,
        listenerNeeded,
        reap,
        refreshRotations,
        unpair,
        listenerPort,
        activePeers: () => readPeersFile(deps.env).peers,
        localCertificate,
    };
}

/** Read active peer metadata without the private tokens, for display and later sync tasks. */
export function activePeerSummaries(store: PeersFile = emptyPeersFile()): PeerPairSummary[] {
    return store.peers.map((peer) => ({
        id: peer.id,
        name: peer.name,
        host: peer.host,
        port: peer.port,
        scopes: peer.scopes,
        status: peer.status,
        inventory: peer.inventory ?? { projects: [], members: [] },
    }));
}
