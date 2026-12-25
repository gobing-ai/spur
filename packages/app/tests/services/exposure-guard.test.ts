import { describe, expect, test } from 'bun:test';
import {
    assertSafeListenerExposure,
    exposureViolations,
    forwardingExposureViolation,
    isLoopbackBind,
} from '../../src/services/exposure-guard';

/**
 * Task 1656 R1 coverage, G94 unified-token policy: bind classification, listener refusals and the
 * gateway forwarding refusal. A non-loopback bind requires the unified operator token for every
 * enabled protocol surface; there is no unauthenticated or legacy-token escape hatch left.
 */

describe('isLoopbackBind (1656 R1)', () => {
    test('accepts localhost, 127/8, ::1 and IPv4-mapped loopback forms', () => {
        for (const host of [
            'localhost',
            'LOCALHOST',
            ' localhost ',
            '127.0.0.1',
            '127.5.6.7',
            '::1',
            '[::1]',
            '0:0:0:0:0:0:0:1',
            '::ffff:7f00:1',
            '::ffff:127.0.0.1',
            '::ffff:127.9.9.9',
            '0:0:0:0:0:ffff:7f00:1',
            '0:0:0:0:0:ffff:127.0.0.1',
        ]) {
            expect([host, isLoopbackBind(host)]).toEqual([host, true]);
        }
    });

    test('treats wildcard, external, unparsable and out-of-range values as external', () => {
        for (const host of ['0.0.0.0', '::', '10.0.0.5', '192.168.1.2', 'example.com', '127.0.0.999', '']) {
            expect([host, isLoopbackBind(host)]).toEqual([host, false]);
        }
    });
});

describe('exposureViolations / assertSafeListenerExposure (1656 R1, G94)', () => {
    const mcp = { surface: 'mcp' as const, enabled: true };

    test('a loopback bind returns no violations even with an enabled surface and no token', () => {
        expect(exposureViolations({ host: 'localhost', surfaces: [mcp], env: {} })).toEqual([]);
        expect(exposureViolations({ host: '::1', surfaces: [mcp], env: {} })).toEqual([]);
    });

    test('an external bind with no enabled surface has no violations (API credentials are enforced separately)', () => {
        expect(exposureViolations({ host: '0.0.0.0', surfaces: [], env: {} })).toEqual([]);
        expect(
            exposureViolations({ host: '0.0.0.0', surfaces: [{ surface: 'mcp', enabled: false }], env: {} }),
        ).toEqual([]);
        expect(exposureViolations({ host: '127.0.0.1', surfaces: [mcp], env: {} })).toEqual([]);
    });

    test('refuses an enabled surface on an external bind when the unified token is unset or empty', () => {
        const undeclared = exposureViolations({ host: '0.0.0.0', surfaces: [mcp], env: {} });
        expect(undeclared).toHaveLength(1);
        expect(undeclared[0]).toContain('server.mcp');
        expect(undeclared[0]).toContain('server.auth.tokenEnv has no token');
        expect(undeclared[0]).toContain('loopback');
        expect(undeclared[0]).not.toContain('is unset or empty');

        const empty = { SPUR_OP_TOKEN: '' };
        expect(
            exposureViolations({ host: '0.0.0.0', surfaces: [mcp], env: empty, authTokenEnv: 'SPUR_OP_TOKEN' })[0],
        ).toContain('(SPUR_OP_TOKEN is unset or empty)');

        expect(
            exposureViolations({
                host: '0.0.0.0',
                surfaces: [mcp],
                env: { SPUR_OP_TOKEN: 'secret' },
                authTokenEnv: 'SPUR_OP_TOKEN',
            }),
        ).toEqual([]);
    });

    test('handles a custom config prefix and reports every violated surface', () => {
        const undeclared = [{ surface: 'a2a' as const, enabled: true }];
        const violations = exposureViolations({
            host: '10.0.0.1',
            surfaces: undeclared,
            env: {},
            configPrefix: 'server.gateway',
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('server.gateway.a2a');

        const surfaces = [
            { surface: 'mcp' as const, enabled: true },
            { surface: 'a2a' as const, enabled: true },
        ];
        const both = exposureViolations({ host: '0.0.0.0', surfaces, env: {} });
        expect(both).toHaveLength(2);
        expect(() => assertSafeListenerExposure({ host: '0.0.0.0', surfaces, env: {} })).toThrow(both.join('; '));
        expect(() =>
            assertSafeListenerExposure({
                host: '0.0.0.0',
                surfaces: [{ surface: 'mcp', enabled: true }],
                env: { TOKEN: 'x' },
                authTokenEnv: 'TOKEN',
            }),
        ).not.toThrow();
    });
});

describe('forwardingExposureViolation (1656 R1, G94)', () => {
    test('refuses an unsafe target project config regardless of the gateway bind', () => {
        const missingToken = forwardingExposureViolation({
            surface: 'mcp',
            projectName: 'proj',
            config: { server: { auth: { tokenEnv: 'MISSING_TOKEN', localApi: 'warn' }, mcp: { enabled: true } } },
            env: {},
        });
        expect(missingToken).toContain('server.auth.tokenEnv has no token');
        expect(missingToken).toContain('(MISSING_TOKEN is unset or empty)');
        expect(missingToken).toContain('server.mcp.enabled');

        const invalid = forwardingExposureViolation({
            surface: 'a2a',
            projectName: 'proj',
            config: { server: { a2a: { enabled: true } } },
            env: {},
        });
        expect(invalid).toContain('server.a2a configuration is invalid');
        expect(invalid).not.toContain('is unset or empty');

        const unset = forwardingExposureViolation({
            surface: 'a2a',
            projectName: 'proj',
            config: { server: { auth: { tokenEnv: 'MISSING_TOKEN', localApi: 'warn' }, a2a: { enabled: true } } },
            env: {},
        });
        expect(unset).toContain('(MISSING_TOKEN is unset or empty)');
        expect(unset).toContain('server.auth.tokenEnv');
    });

    test('accepts a present unified token, a disabled surface, and env-only defaults', () => {
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: { server: { auth: { tokenEnv: 'TOKEN', localApi: 'warn' }, mcp: { enabled: true } } },
                env: { TOKEN: 'secret' },
            }),
        ).toBeNull();
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: { server: { mcp: { enabled: false } } },
                env: {},
            }),
        ).toBeNull();
        expect(forwardingExposureViolation({ surface: 'mcp', projectName: 'proj', config: null, env: {} })).toBeNull();
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: null,
                env: { SPUR_MCP_ENABLED: 'true', SPUR_AUTH_TOKEN_ENV: 'TOKEN', TOKEN: 'secret' },
            }),
        ).toBeNull();
    });
});
