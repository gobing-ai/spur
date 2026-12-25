import { networkInterfaces } from 'node:os';
import type { PeerService } from '@gobing-ai/spur-app';

/**
 * The TLS peer listener (G93 1707 R4/R5, design §3.2): binds this machine's non-loopback IPv4
 * addresses on the peer port, so it can share the gateway's port number with a loopback gateway
 * bind. It serves the pairing exchange and peer-credentialed routes only; plain HTTP fails the TLS
 * handshake before any handler runs.
 */

/** One running peer listener. */
export interface PeerListenerHandle {
    /** Exact addresses bound. */
    hosts: string[];
    /** Actual bound port (same for every address). */
    port: number;
    stop(): void;
}

/** Non-loopback IPv4 interface addresses of this machine, in OS order (deduplicated). */
export function nonLoopbackIpv4Addresses(): string[] {
    const out: string[] = [];
    for (const entries of Object.values(networkInterfaces())) {
        for (const entry of entries ?? []) {
            if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
        }
    }
    return [...new Set(out)];
}

/** Options for {@link startPeerListener}. */
export interface StartPeerListenerOptions {
    /** Test seam: exact bind addresses; omitted uses this machine's non-loopback IPv4 addresses. */
    hosts?: readonly string[];
    port: number;
    cert: string;
    key: string;
    fetch: (req: Request, remoteAddress?: string) => Promise<Response>;
}

/** Bind the TLS peer listener on every selected address; actionable error when the port is taken. */
export function startPeerListener(options: StartPeerListenerOptions): PeerListenerHandle {
    const discovered =
        options.hosts !== undefined && options.hosts.length > 0 ? [...options.hosts] : nonLoopbackIpv4Addresses();
    const hosts = discovered.length > 0 ? discovered : ['127.0.0.1'];
    const servers: Array<{ stop(closeActiveConnections?: boolean): void }> = [];
    let boundPort = options.port;
    try {
        for (const host of hosts) {
            const remoteByRequest = new WeakMap<Request, string>();
            const server = Bun.serve({
                hostname: host,
                port: boundPort,
                tls: { cert: options.cert, key: options.key },
                fetch: (req, serverForRequest) => {
                    // Peer event streams and agent work stay quiet longer than Bun's 10 s default; a
                    // connection that never sends a request still gets it.
                    serverForRequest.timeout(req, 0);
                    const info =
                        typeof serverForRequest?.requestIP === 'function' ? serverForRequest.requestIP(req) : null;
                    if (
                        info !== null &&
                        info !== undefined &&
                        typeof info.address === 'string' &&
                        info.address !== ''
                    ) {
                        remoteByRequest.set(req, info.address);
                    }
                    return options.fetch(req, remoteByRequest.get(req));
                },
            });
            servers.push(server);
            if (boundPort === 0) boundPort = server.port ?? 0;
        }
    } catch (err) {
        for (const server of servers) server.stop(true);
        const code = (err as { code?: unknown })?.code;
        if (code === 'EADDRINUSE') {
            throw new Error(
                `Peer listener port ${options.port} is already in use; set server.gateway.peerPort to a distinct port`,
            );
        }
        throw err;
    }
    return {
        hosts,
        port: boundPort,
        stop: () => {
            for (const server of servers) server.stop(true);
        },
    };
}

/** The subset of the pairing service the listener manager drives. */
export type PeerListenerService = Pick<
    PeerService,
    'listenerNeeded' | 'localCertificate' | 'listenerPort' | 'handlePeerRequest' | 'reap' | 'refreshRotations'
>;

/** Options for {@link createPeerListenerManager}. */
export interface PeerListenerManagerOptions {
    service: PeerListenerService;
    /** Bind addresses; defaults to this machine's non-loopback IPv4 addresses (fallback loopback). */
    hosts?: () => readonly string[];
    /** Lifecycle tick (default 2000 ms): reaps expired state and picks up address changes (R5). */
    intervalMs?: number;
}

/** Keeps the TLS peer listener open exactly while an invite, a pending exchange or a peer exists. */
export interface PeerListenerManager {
    sync(): void;
    stop(): void;
}

/** Create the lifecycle manager; owns the interval and every listener it opened. */
export function createPeerListenerManager(options: PeerListenerManagerOptions): PeerListenerManager {
    const hostsFor = () => {
        const selected = options.hosts === undefined ? nonLoopbackIpv4Addresses() : [...options.hosts()];
        return selected.length > 0 ? selected : ['127.0.0.1'];
    };
    let listener: PeerListenerHandle | undefined;
    let listenerKey: string | undefined;

    function sync(): void {
        let needed = false;
        try {
            needed = options.service.listenerNeeded();
        } catch {
            needed = false;
        }
        if (!needed) {
            if (listener !== undefined) {
                listener.stop();
                listener = undefined;
                listenerKey = undefined;
            }
            return;
        }
        const hosts = hostsFor();
        const key = hosts.join(',');
        if (listener !== undefined && listenerKey === key) return;
        if (listener !== undefined) {
            listener.stop();
            listener = undefined;
        }
        const certificate = options.service.localCertificate();
        listener = startPeerListener({
            hosts,
            port: options.service.listenerPort(),
            cert: certificate.certPem,
            key: certificate.keyPem,
            fetch: (req, remoteAddress) =>
                options.service.handlePeerRequest(req, remoteAddress === undefined ? {} : { remoteAddress }),
        });
        listenerKey = key;
    }

    const tick = setInterval(() => {
        try {
            options.service.reap();
            sync();
        } catch {
            // Best-effort lifecycle sync; the next tick retries.
        }
        void options.service.refreshRotations().catch(() => {});
    }, options.intervalMs ?? 2000);
    (tick as { unref?: () => void }).unref?.();

    return {
        sync,
        stop: () => {
            clearInterval(tick);
            listener?.stop();
            listener = undefined;
            listenerKey = undefined;
        },
    };
}
