import { describe, expect, test } from 'bun:test';
import { startGateway } from '../src/gateway';

/** The shared exposure policy's unit cases live beside the source: packages/app/tests/services/exposure-guard.test.ts. */
const baseDeps = {
    listProjects: async () => [],
    ensureUpstream: async () => 0,
    port: 0,
};

describe('startGateway external exposure (1656 R1, G94 unified token)', () => {
    test('refuses an external bind with an enabled MCP surface missing its unified operator token before binding', () => {
        expect(() =>
            startGateway({
                port: 0,
                host: '0.0.0.0',
                deps: { ...baseDeps },
                mcp: { enabled: true, tokenEnv: 'SPUR_TEST_GATEWAY_TOKEN', env: {} },
            }),
        ).toThrow(/refusing external listener.*server\.auth\.tokenEnv/);
        expect(() =>
            startGateway({
                port: 0,
                host: '0.0.0.0',
                deps: { ...baseDeps },
                mcp: { enabled: true, env: {} },
            }),
        ).toThrow(/refusing external listener.*server\.auth\.tokenEnv/);
    });

    test('binds a loopback gateway without a token and an external one with the unified token', () => {
        const loopback = startGateway({
            port: 0,
            host: '127.0.0.1',
            deps: { ...baseDeps },
            mcp: { enabled: true, env: {} },
        });
        try {
            expect(loopback.url.startsWith('http://127.0.0.1:')).toBe(true);
        } finally {
            loopback.stop();
        }
        const external = startGateway({
            port: 0,
            host: '0.0.0.0',
            deps: { ...baseDeps },
            mcp: {
                enabled: true,
                tokenEnv: 'SPUR_TEST_GATEWAY_TOKEN',
                env: { SPUR_TEST_GATEWAY_TOKEN: 'token' },
            },
        });
        try {
            expect(external.url.startsWith('http://0.0.0.0:')).toBe(true);
        } finally {
            external.stop();
        }
    });

    test('binds an external gateway with no enabled protocol surface (credentials are required on /api/*)', () => {
        const external = startGateway({ port: 0, host: '0.0.0.0', deps: { ...baseDeps } });
        try {
            expect(external.url.startsWith('http://0.0.0.0:')).toBe(true);
        } finally {
            external.stop();
        }
    });
});
