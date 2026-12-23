import { describe, expect, test } from 'bun:test';
import { startGateway } from '../src/gateway';

/** The shared exposure policy's unit cases live beside the source: packages/app/tests/services/exposure-guard.test.ts. */
const baseDeps = {
    listProjects: async () => [],
    ensureUpstream: async () => 0,
    port: 0,
};

describe('startGateway external exposure (1656 R1)', () => {
    test('refuses an external bind with an enabled MCP surface missing its token before binding', () => {
        expect(() =>
            startGateway({
                port: 0,
                host: '0.0.0.0',
                deps: { ...baseDeps },
                mcp: { enabled: true, authEnv: 'SPUR_TEST_GATEWAY_TOKEN', env: {} },
            }),
        ).toThrow(/refusing external listener.*server\.mcp\.authEnv/);
        expect(() =>
            startGateway({
                port: 0,
                host: '0.0.0.0',
                deps: { ...baseDeps },
                mcp: { enabled: true, allowUnauthenticated: true, env: {} },
            }),
        ).toThrow(/allowUnauthenticated/);
    });

    test('refuses an external bind that would forward the open /api/* without the opt-in', () => {
        expect(() => startGateway({ port: 0, host: '0.0.0.0', deps: { ...baseDeps } })).toThrow(
            /server\.allowUnauthenticatedApi: true/,
        );
    });

    test('binds a loopback gateway with allowUnauthenticated and an external one with a token', () => {
        const loopback = startGateway({
            port: 0,
            host: '127.0.0.1',
            deps: { ...baseDeps },
            mcp: { enabled: true, allowUnauthenticated: true, env: {} },
        });
        try {
            expect(loopback.url.startsWith('http://127.0.0.1:')).toBe(true);
        } finally {
            loopback.stop();
        }
        const external = startGateway({
            port: 0,
            host: '0.0.0.0',
            allowUnauthenticatedApi: true,
            deps: { ...baseDeps },
            mcp: { enabled: true, authEnv: 'SPUR_TEST_GATEWAY_TOKEN', env: { SPUR_TEST_GATEWAY_TOKEN: 'token' } },
        });
        try {
            expect(external.url.startsWith('http://0.0.0.0:')).toBe(true);
        } finally {
            external.stop();
        }
    });
});
