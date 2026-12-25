import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import {
    createPrivateTempDirectorySync,
    readPrivateRegularFile,
    readTextFileOrNull,
    removePathSync,
    writePrivateFileAtomic,
} from '@gobing-ai/spur-domain';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';

/**
 * Machine peer certificate, invite-code grammar and the pinned TLS dial (G93 1707 R1/R4,
 * `docs/design/unified-auth-and-pairing.md` §3.2).
 *
 * The certificate is one self-signed P-256 pair per machine under `~/.config/spur/` (key 0600),
 * created with the system `openssl`. The invite code is `<fingerprint>-<secret>` in Crockford
 * base32: the first 128 bits of the certificate's SHA-256 plus an 80-bit random secret. Pinning
 * uses `fetch` with `tls: { ca: <peer certificate>, serverName: 'spur-peer' }`, which Bun refuses
 * before the request is sent when the certificate differs.
 */

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const FINGERPRINT_CHARS = 26;
const SECRET_BYTES = 10;
const SECRET_CHARS = 16;
const DEFAULT_OPENSSL_PATH = '/usr/bin/openssl';
const PEER_CERT_SERVER_NAME = 'spur-peer';

/** Encode bytes as Crockford base32 (no padding; trailing bits zero-filled). */
export function encodeCrockfordBase32(bytes: Uint8Array): string {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of bytes) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += CROCKFORD_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += CROCKFORD_ALPHABET[(value << (5 - bits)) & 31];
    return out;
}

/** Decode Crockford base32 text; accepts lowercase and the I/L/O aliases; null on any invalid char. */
export function decodeCrockfordBase32(text: string): Uint8Array | null {
    const normalized = text.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const char of normalized) {
        const index = CROCKFORD_ALPHABET.indexOf(char);
        if (index < 0) return null;
        value = (value << 5) | index;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }
    return new Uint8Array(bytes);
}

/** PEM certificate body → DER bytes. */
export function certificateDer(certPem: string): Buffer | null {
    const match = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(certPem);
    if (match === null) return null;
    const body = match[1]?.replace(/\s+/g, '') ?? '';
    if (body === '' || !/^[A-Za-z0-9+/=]+$/.test(body)) return null;
    const der = Buffer.from(body, 'base64');
    return der.length === 0 ? null : der;
}

/** The certificate's invite fingerprint: first 128 bits of SHA-256(DER) in Crockford base32. */
export function certificateFingerprint(certPem: string): string {
    const der = certificateDer(certPem);
    if (der === null) throw new Error('peer certificate is not a PEM X.509 certificate');
    const digest = createHash('sha256').update(der).digest();
    return encodeCrockfordBase32(new Uint8Array(digest.subarray(0, 16)));
}

/** Generate an 80-bit invite secret in Crockford base32 (16 chars). */
export function generateInviteSecret(): string {
    return encodeCrockfordBase32(new Uint8Array(randomBytes(SECRET_BYTES)));
}

/** Build the invite code from a certificate fingerprint and secret. */
export function buildInviteCode(fingerprint: string, secret: string): string {
    return `${fingerprint}-${secret}`;
}

/** Parse `<fingerprint>-<secret>`; any malformed code is null (callers refuse identically). */
export function parseInviteCode(code: string): { fingerprint: string; secret: string } | null {
    const trimmed = code.trim();
    const dash = trimmed.indexOf('-');
    if (dash < 0 || trimmed.indexOf('-', dash + 1) >= 0) return null;
    const fingerprint = trimmed.slice(0, dash).toUpperCase();
    const secret = trimmed.slice(dash + 1).toUpperCase();
    if (fingerprint.length !== FINGERPRINT_CHARS || secret.length !== SECRET_CHARS) return null;
    if (decodeCrockfordBase32(fingerprint) === null || decodeCrockfordBase32(secret) === null) return null;
    return { fingerprint, secret };
}

/** A machine's self-signed pairing certificate and key (PEM). */
export interface PeerCertificate {
    certPem: string;
    keyPem: string;
    fingerprint: string;
}

/** Machine config directory used for the pairing certificate, key and peer store. */
export function spurConfigDir(env: Record<string, string | undefined>): string {
    const home = env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
    return join(home, '.config', 'spur');
}

/** Paths of the machine's pairing certificate and private key (`~/.config/spur/peer-*.pem`). */
export function peerCertificatePaths(env: Record<string, string | undefined>): { cert: string; key: string } {
    const dir = spurConfigDir(env);
    return { cert: join(dir, 'peer-cert.pem'), key: join(dir, 'peer-key.pem') };
}

/** Refusal raised before any request when the peer's certificate differs from the invite pin. */
export class PeerCertificateMismatchError extends Error {
    override name = 'PeerCertificateMismatchError';
    constructor() {
        super('the peer certificate does not match the invite code; run spur projects pair again with a fresh invite');
    }
}

/** Refusal raised when no peer listener answers at the address. */
export class PeerUnreachableError extends Error {
    override name = 'PeerUnreachableError';
    constructor(
        readonly host: string,
        readonly port: number,
        reason: string,
    ) {
        super(`peer ${host}:${port} is unreachable: ${reason}`);
    }
}

/** Generate a self-signed P-256 certificate with the system openssl; throws an install hint if absent. */
function generatePeerCertificate(opensslPath: string): PeerCertificate {
    const dir = createPrivateTempDirectorySync('spur-peer-cert-');
    try {
        const keyTmp = join(dir, 'key.pem');
        const certTmp = join(dir, 'cert.pem');
        const result = new NodeSyncProcessExecutor().runSync({
            command: opensslPath,
            args: [
                'req',
                '-x509',
                '-newkey',
                'ec',
                '-pkeyopt',
                'ec_paramgen_curve:P-256',
                '-pkeyopt',
                'ec_param_enc:named_curve',
                '-nodes',
                '-keyout',
                keyTmp,
                '-out',
                certTmp,
                '-days',
                '3650',
                '-subj',
                '/CN=spur-peer',
                '-addext',
                'subjectAltName=DNS:spur-peer',
            ],
        });
        if (result.exitCode !== 0) {
            const detail = result.stderr.trim();
            throw new Error(
                `machine pairing needs OpenSSL at ${opensslPath}; install OpenSSL (for example brew install openssl) and retry${detail === '' ? '' : ` (${detail})`}`,
            );
        }
        const certPem = readTextFileOrNull(certTmp);
        const keyPem = readTextFileOrNull(keyTmp);
        if (certPem === null || keyPem === null || certificateDer(certPem) === null) {
            throw new Error(
                'machine pairing could not generate a peer certificate with OpenSSL; retry after checking OpenSSL',
            );
        }
        return { certPem, keyPem, fingerprint: certificateFingerprint(certPem) };
    } finally {
        removePathSync(dir);
    }
}

/**
 * Load this machine's pairing certificate, creating it once (0600 files) when absent. A partial or
 * insecure pair of files fails closed instead of silently replacing the pinned identity.
 */
export function ensurePeerCertificate(
    env: Record<string, string | undefined>,
    options: { opensslPath?: string } = {},
): PeerCertificate {
    const paths = peerCertificatePaths(env);
    const certRead = readPrivateRegularFile(paths.cert);
    const keyRead = readPrivateRegularFile(paths.key);
    if (certRead.kind === 'ok' && keyRead.kind === 'ok') {
        return { certPem: certRead.text, keyPem: keyRead.text, fingerprint: certificateFingerprint(certRead.text) };
    }
    if (certRead.kind !== 'absent' || keyRead.kind !== 'absent') {
        throw new Error(
            `peer certificate files at ${paths.cert} and ${paths.key} are incomplete or insecure; remove both files and retry`,
        );
    }
    const generated = generatePeerCertificate(options.opensslPath ?? DEFAULT_OPENSSL_PATH);
    writePrivateFileAtomic(paths.cert, generated.certPem);
    writePrivateFileAtomic(paths.key, generated.keyPem);
    return generated;
}

/** DER bytes → PEM certificate text. */
export function pemFromDer(der: Buffer): string {
    const base64 = der.toString('base64');
    const lines = base64.match(/.{1,64}/g) ?? [];
    return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * Read the certificate a peer listener presents, without sending any HTTP request (R4): a
 * node:tls handshake reads the certificate first; callers compare its fingerprint before secrets
 * travel. Rejects unreachable hosts with a typed error.
 */
export function readPeerCertificate(host: string, port: number, timeoutMs = 5_000): Promise<string> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const socket = tlsConnect({ host, port, servername: PEER_CERT_SERVER_NAME, rejectUnauthorized: false }, () => {
            const cert = socket.getPeerCertificate(true);
            const raw = cert?.raw;
            socket.end();
            if (!settled) {
                settled = true;
                if (raw === undefined || raw.length === 0) {
                    reject(new PeerUnreachableError(host, port, 'the peer presented no certificate'));
                    return;
                }
                resolve(pemFromDer(raw));
            }
        });
        socket.setTimeout(timeoutMs, () => {
            socket.destroy();
            if (!settled) {
                settled = true;
                reject(new PeerUnreachableError(host, port, 'TLS handshake timed out'));
            }
        });
        socket.on('error', (error: Error) => {
            if (!settled) {
                settled = true;
                reject(new PeerUnreachableError(host, port, error.message));
            }
        });
    });
}

interface PinnedFetchInit extends RequestInit {
    tls?: { ca?: string; serverName?: string };
}

/**
 * Pinned HTTPS request: the certificate is passed as `tls.ca` with `serverName: 'spur-peer'`, so
 * Bun refuses any other certificate before the request (and its bearer/secrets) is sent. Redirects
 * are refused outright.
 */
export function pinnedFetch(
    certPem: string,
    url: string,
    init: RequestInit = {},
    fetchImpl: typeof fetch = fetch,
    options: { redirect?: RequestInit['redirect'] } = {},
): Promise<Response> {
    const pinned: PinnedFetchInit = {
        ...init,
        redirect: options.redirect ?? 'error',
        tls: { ca: certPem, serverName: PEER_CERT_SERVER_NAME },
    };
    return fetchImpl(url, pinned as RequestInit);
}
