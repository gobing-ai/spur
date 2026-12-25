import { describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildInviteCode,
    certificateDer,
    certificateFingerprint,
    decodeCrockfordBase32,
    encodeCrockfordBase32,
    ensurePeerCertificate,
    generateInviteSecret,
    InviteRefusalError,
    PeerCertificateMismatchError,
    PeerPairError,
    parseInviteCode,
    peerCertificatePaths,
    spurConfigDir,
} from '@gobing-ai/spur-app';

/** G93 1707 unit coverage for the certificate grammar, peer store and internal peer principals. */

function tempHome(): string {
    return mkdtempSync(join(tmpdir(), 'spur-peer-unit-'));
}

describe('peer certificate and invite code grammar (1707 R1/R4)', () => {
    test('Crockford base32 roundtrips and rejects invalid characters', () => {
        const bytes = new Uint8Array([0, 1, 31, 32, 255, 128]);
        const encoded = encodeCrockfordBase32(bytes);
        expect(encoded).toMatch(/^[0-9A-HJKMNP-TV-Z]+$/);
        expect(decodeCrockfordBase32(encoded)).toEqual(bytes);
        // Lowercase and the I/L/O aliases decode; unknown symbols are null.
        expect(decodeCrockfordBase32('0O1I')).toEqual(decodeCrockfordBase32('0011'));
        expect(decodeCrockfordBase32('U')).toBeNull();
        expect(decodeCrockfordBase32('!')).toBeNull();
    });

    test('invite secret and code shapes validate strictly', () => {
        const secret = generateInviteSecret();
        expect(secret).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);
        expect(generateInviteSecret()).not.toBe(secret);
        const fingerprint = encodeCrockfordBase32(new Uint8Array(16)).slice(0, 26);
        const code = buildInviteCode(fingerprint, secret);
        expect(parseInviteCode(code)).toEqual({ fingerprint, secret });
        // Lowercase input normalizes; malformed lengths, dashes or characters refuse.
        expect(parseInviteCode(code.toLowerCase())).toEqual({ fingerprint, secret });
        expect(parseInviteCode(`${fingerprint}-${secret}-extra`)).toBeNull();
        expect(parseInviteCode('short-code')).toBeNull();
        expect(parseInviteCode(`${fingerprint}-U000000000000000`)).toBeNull();
    });

    test('certificate fingerprint derives from DER and rejects non-PEM input', () => {
        expect(() => certificateFingerprint('not a certificate')).toThrow(/PEM X.509/);
        expect(certificateDer('-----BEGIN CERTIFICATE-----\n\n-----END CERTIFICATE-----\n')).toBeNull();
        expect(certificateDer('-----BEGIN CERTIFICATE-----\n***\n-----END CERTIFICATE-----\n')).toBeNull();
    });

    test('ensurePeerCertificate creates once with 0600 files and reports missing openssl', () => {
        const home = tempHome();
        const env = { HOME: home };
        expect(spurConfigDir(env)).toBe(join(home, '.config', 'spur'));
        expect(peerCertificatePaths(env)).toEqual({
            cert: join(home, '.config', 'spur', 'peer-cert.pem'),
            key: join(home, '.config', 'spur', 'peer-key.pem'),
        });
        // Missing openssl: refuses with an install hint and writes no certificate.
        expect(() => ensurePeerCertificate(env, { opensslPath: join(home, 'missing-openssl') })).toThrow(
            /needs OpenSSL/,
        );
        const cert = ensurePeerCertificate(env);
        expect(cert.fingerprint).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
        expect(certificateFingerprint(cert.certPem)).toBe(cert.fingerprint);
        const first = readFileSync(peerCertificatePaths(env).cert, 'utf8');
        const again = ensurePeerCertificate(env);
        expect(again.certPem).toBe(first);
        expect(statSync(peerCertificatePaths(env).cert).mode & 0o777).toBe(0o600);
        expect(statSync(peerCertificatePaths(env).key).mode & 0o777).toBe(0o600);

        // A partial or insecure pair fails closed instead of silently minting a new identity.
        const partialHome = tempHome();
        const partialEnv = { HOME: partialHome };
        const paths = peerCertificatePaths(partialEnv);
        mkdirSync(join(partialHome, '.config', 'spur'), { recursive: true });
        writeFileSync(paths.key, cert.keyPem, { mode: 0o600 });
        expect(() => ensurePeerCertificate(partialEnv)).toThrow(/incomplete or insecure/);
        writeFileSync(paths.cert, cert.certPem, { mode: 0o644 });
        expect(() => ensurePeerCertificate(partialEnv)).toThrow(/incomplete or insecure/);
        chmodSync(paths.cert, 0o600);
        expect(ensurePeerCertificate(partialEnv).certPem).toBe(cert.certPem);
    });

    test('typed errors carry stable names', () => {
        expect(new PeerCertificateMismatchError().message).toContain('pair again');
        expect(new InviteRefusalError().message).toBe('invite code refused');
        const pairError = new PeerPairError(409, 'CODE', 'message');
        expect(pairError.status).toBe(409);
        expect(pairError.code).toBe('CODE');
    });
});
