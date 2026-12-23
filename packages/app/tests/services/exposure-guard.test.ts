import { describe, expect, test } from 'bun:test';
import {
    assertSafeListenerExposure,
    exposureViolations,
    forwardingExposureViolation,
    isLoopbackBind,
} from '../../src/services/exposure-guard';

/**
 * Task 1656 R1 coverage: the shared fail-closed exposure policy (bind classification, listener
 * refusals, gateway forwarding refusal). These unit cases keep the per-file coverage gate green.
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

describe('exposureViolations / assertSafeListenerExposure (1656 R1)', () => {
    const mcp = { surface: 'mcp' as const, enabled: true, authEnv: 'SPUR_TEST_TOKEN' };

    test('a loopback bind returns no violations, even with allowUnauthenticated', () => {
        const open = [{ surface: 'mcp' as const, enabled: true, authEnv: undefined, allowUnauthenticated: true }];
        expect(
            exposureViolations({ host: 'localhost', allowUnauthenticatedApi: true, surfaces: open, env: {} }),
        ).toEqual([]);
        expect(exposureViolations({ host: '::1', allowUnauthenticatedApi: true, surfaces: open, env: {} })).toEqual([]);
    });

    test('an external bind is refused until the open /api/* is accepted', () => {
        const check = (host: string, allowUnauthenticatedApi?: boolean) =>
            exposureViolations({ host, allowUnauthenticatedApi, surfaces: [], env: {} });
        expect(check('0.0.0.0')[0]).toContain('server.allowUnauthenticatedApi: true');
        expect(check('::', false)).toHaveLength(1);
        expect(check('::', true)).toEqual([]);
        expect(check('127.0.0.1')).toEqual([]);
    });

    test('a disabled surface never produces a violation', () => {
        const disabled = [{ surface: 'mcp' as const, enabled: false, authEnv: undefined }];
        expect(
            exposureViolations({ host: '0.0.0.0', allowUnauthenticatedApi: true, surfaces: disabled, env: {} }),
        ).toEqual([]);
    });

    test('names the unset token variable when the authEnv is declared but empty', () => {
        const violations = exposureViolations({
            host: '0.0.0.0',
            allowUnauthenticatedApi: true,
            surfaces: [mcp],
            env: {},
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('server.mcp.authEnv');
        expect(violations[0]).toContain('(SPUR_TEST_TOKEN is unset or empty)');
        expect(violations[0]).toContain('loopback');

        expect(
            exposureViolations({
                host: '0.0.0.0',
                allowUnauthenticatedApi: true,
                surfaces: [mcp],
                env: { SPUR_TEST_TOKEN: '' },
            }),
        ).toHaveLength(1);
        expect(
            exposureViolations({
                host: '0.0.0.0',
                allowUnauthenticatedApi: true,
                surfaces: [mcp],
                env: { SPUR_TEST_TOKEN: 'secret' },
            }),
        ).toEqual([]);
    });

    test('handles an undeclared authEnv and a custom config prefix', () => {
        const undeclared = [{ surface: 'a2a' as const, enabled: true, authEnv: null }];
        const violations = exposureViolations({
            host: '10.0.0.1',
            allowUnauthenticatedApi: true,
            surfaces: undeclared,
            env: {},
            configPrefix: 'server.gateway',
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('server.gateway.a2a.authEnv has no token');
        expect(violations[0]).not.toContain('is unset or empty');

        const emptyName = [{ surface: 'a2a' as const, enabled: true, authEnv: '' }];
        expect(
            exposureViolations({ host: '10.0.0.1', allowUnauthenticatedApi: true, surfaces: emptyName, env: {} })[0],
        ).not.toContain('is unset or empty');
    });

    test('refuses allowUnauthenticated on an external bind and names the policy remedy', () => {
        const open = [{ surface: 'mcp' as const, enabled: true, authEnv: 'TOKEN', allowUnauthenticated: true }];
        const violations = exposureViolations({
            host: '192.168.1.2',
            allowUnauthenticatedApi: true,
            surfaces: open,
            env: { TOKEN: 'x' },
        });
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('server.mcp.allowUnauthenticated=true');
        expect(violations[0]).toContain('loopback');
    });

    test('reports every violated surface and assertSafeListenerExposure throws their join', () => {
        const surfaces = [
            { surface: 'mcp' as const, enabled: true, authEnv: null },
            { surface: 'a2a' as const, enabled: true, authEnv: null },
        ];
        const violations = exposureViolations({ host: '0.0.0.0', allowUnauthenticatedApi: true, surfaces, env: {} });
        expect(violations).toHaveLength(2);
        expect(() =>
            assertSafeListenerExposure({ host: '0.0.0.0', allowUnauthenticatedApi: true, surfaces, env: {} }),
        ).toThrow(violations.join('; '));
        expect(() =>
            assertSafeListenerExposure({
                host: '0.0.0.0',
                allowUnauthenticatedApi: true,
                surfaces: [{ surface: 'mcp', enabled: true, authEnv: 'TOKEN' }],
                env: { TOKEN: 'x' },
            }),
        ).not.toThrow();
    });
});

describe('forwardingExposureViolation (1656 R1)', () => {
    test('refuses an unsafe target project config regardless of the gateway bind', () => {
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: { server: { mcp: { enabled: true, allowUnauthenticated: true } } },
                env: {},
            }),
        ).toContain('allowUnauthenticated');

        const noAuthEnv = forwardingExposureViolation({
            surface: 'a2a',
            projectName: 'proj',
            config: { server: { a2a: { enabled: true } } },
            env: {},
        });
        expect(noAuthEnv).toContain('server.a2a configuration is invalid');
        expect(noAuthEnv).not.toContain('is unset or empty');

        const unset = forwardingExposureViolation({
            surface: 'a2a',
            projectName: 'proj',
            config: { server: { a2a: { enabled: true, authEnv: 'MISSING_TOKEN' } } },
            env: {},
        });
        expect(unset).toContain('(MISSING_TOKEN is unset or empty)');
    });

    test('accepts a present token, a disabled surface, and env-only defaults', () => {
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: { server: { mcp: { enabled: true, authEnv: 'TOKEN' } } },
                env: { TOKEN: 'secret' },
            }),
        ).toBeNull();
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: { server: { mcp: { enabled: false, authEnv: 'MISSING_TOKEN' } } },
                env: {},
            }),
        ).toBeNull();
        expect(forwardingExposureViolation({ surface: 'mcp', projectName: 'proj', config: null, env: {} })).toBeNull();
        expect(
            forwardingExposureViolation({
                surface: 'mcp',
                projectName: 'proj',
                config: null,
                env: { SPUR_MCP_ENABLED: 'true', SPUR_MCP_AUTH_ENV: 'TOKEN', TOKEN: 'secret' },
            }),
        ).toBeNull();
    });
});
