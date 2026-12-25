import { describe, expect, test } from 'bun:test';
import {
    extractBearerToken,
    hasForwardingHeaders,
    hostHeaderHostname,
    isGenuinelyLocalIngress,
    isLoopbackRemoteAddress,
    remoteAddressFromRequest,
} from '../../src/services/local-ingress';

describe('local ingress classification (G93 1705 R2)', () => {
    test('requires listener, remote address and Host loopback with no forwarding header', () => {
        const base = {
            listenerLoopback: true,
            remoteAddress: '127.0.0.1',
            hostHeader: 'localhost:3000',
            forwardingHeaders: false,
        };
        expect(isGenuinelyLocalIngress(base)).toBe(true);
        expect(isGenuinelyLocalIngress({ ...base, listenerLoopback: false })).toBe(false);
        expect(isGenuinelyLocalIngress({ ...base, remoteAddress: '10.0.0.5' })).toBe(false);
        expect(isGenuinelyLocalIngress({ ...base, remoteAddress: undefined })).toBe(false);
        expect(isGenuinelyLocalIngress({ ...base, hostHeader: 'board.example.com' })).toBe(false);
        expect(isGenuinelyLocalIngress({ ...base, hostHeader: undefined })).toBe(false);
        expect(isGenuinelyLocalIngress({ ...base, forwardingHeaders: true })).toBe(false);

        expect(hostHeaderHostname('[::1]:3000')).toBe('::1');
        expect(hostHeaderHostname('localhost')).toBe('localhost');
        expect(hostHeaderHostname('  ')).toBeUndefined();
        expect(hostHeaderHostname('[broken')).toBeUndefined();
        expect(isLoopbackRemoteAddress('::1')).toBe(true);
        expect(isLoopbackRemoteAddress('fe80::1%lo0')).toBe(false);
        expect(isLoopbackRemoteAddress('')).toBe(false);

        expect(hasForwardingHeaders((name) => (name === 'x-forwarded-for' ? '203.0.113.1' : undefined))).toBe(true);
        expect(hasForwardingHeaders(() => undefined)).toBe(false);
        expect(extractBearerToken('Bearer abc')).toBe('abc');
        expect(extractBearerToken('Bearer   ')).toBeUndefined();
        expect(extractBearerToken('Basic abc')).toBeUndefined();
        expect(extractBearerToken(null)).toBeUndefined();
    });

    test('reads the socket peer address from Bun server env, including fail-closed shapes', () => {
        const raw = new Request('http://localhost/x');
        expect(remoteAddressFromRequest(raw, { requestIP: () => ({ address: '127.0.0.1' }) })).toBe('127.0.0.1');
        expect(remoteAddressFromRequest(raw, { server: { requestIP: () => ({ address: '::1' }) } })).toBe('::1');
        expect(remoteAddressFromRequest(raw, { requestIP: () => null })).toBeUndefined();
        expect(remoteAddressFromRequest(raw, {})).toBeUndefined();
        expect(
            remoteAddressFromRequest(raw, {
                requestIP: () => {
                    throw new Error('gone');
                },
            }),
        ).toBeUndefined();
        expect(remoteAddressFromRequest(undefined, { requestIP: () => ({ address: '127.0.0.1' }) })).toBeUndefined();
    });
});
