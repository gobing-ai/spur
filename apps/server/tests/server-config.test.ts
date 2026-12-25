import { describe, expect, test } from 'bun:test';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { serverBootstrapConfig } from '../src/server-config';

describe('serverBootstrapConfig', () => {
    test('disables runtime facilities in test mode', () => {
        const config = serverBootstrapConfig({ NODE_ENV: 'test' });

        expect(config.logging.enabled).toBe(false);
        expect(config.telemetry.enabled).toBe(false);
        expect(config.events.enabled).toBe(true);
        expect(config.jobqueue.enabled).toBe(false);
        expect(config.scheduler.enabled).toBe(false);
    });

    test('honors an explicitly disabled scheduler in project config', () => {
        const config = serverBootstrapConfig({}, { bootstrap: { scheduler: { enabled: false } } });
        expect(config.scheduler.enabled).toBe(false);
    });

    test('resolves the logging settings', () => {
        const config = serverBootstrapConfig({ SPUR_LOG_LEVEL: 'debug' });

        expect(config.logging).toEqual({ enabled: true, level: 'debug', console: false });
    });

    test('uses production defaults when optional settings are absent', () => {
        const config = serverBootstrapConfig({});

        expect(config.logging).toEqual({ enabled: true, level: 'info', console: false });
        expect(config.jobqueue.enabled).toBe(true);
        expect(config.scheduler.enabled).toBe(true);
    });

    test('reads server.mcp, server.a2a and server.auth from spurConfig (.spur/config.yaml) and lets env vars override', () => {
        const spurConfig = spurConfigSchema.parse({
            server: {
                auth: { tokenEnv: 'SPUR_MCP_TOKEN' },
                mcp: { enabled: true, namespace: 'sp' },
                a2a: { enabled: true },
                gateway: { port: 3070 },
            },
        });
        const fromYaml = serverBootstrapConfig({ NODE_ENV: 'test' }, spurConfig);
        expect(fromYaml.mcp).toEqual({ enabled: true, namespace: 'sp' });
        expect(fromYaml.a2a).toEqual({ enabled: true });
        expect(fromYaml.auth).toEqual({ tokenEnv: 'SPUR_MCP_TOKEN' });
        // K44 1450: the gateway carries no MCP config of its own; server.mcp drives its root /mcp.
        expect(fromYaml.gateway).toEqual({ port: 3070, explicit: true });

        const overridden = serverBootstrapConfig(
            {
                NODE_ENV: 'test',
                SPUR_MCP_ENABLED: 'false',
                SPUR_AUTH_TOKEN_ENV: 'OVERRIDE_TOKEN',
                SPUR_GATEWAY_PORT: '4123',
            },
            spurConfig,
        );
        expect(overridden.mcp?.enabled).toBe(false);
        expect(overridden.auth?.tokenEnv).toBe('OVERRIDE_TOKEN');
        expect(overridden.gateway).toEqual({ port: 4123, explicit: true });
    });

    test('spurConfigSchema refuses server.mcp.enabled or server.a2a.enabled without the unified token variable', () => {
        expect(spurConfigSchema.safeParse({ server: { mcp: { enabled: true } } }).success).toBe(false);
        expect(spurConfigSchema.safeParse({ server: { a2a: { enabled: true } } }).success).toBe(false);
        // G94 retired the unauthenticated escape hatch: it no longer satisfies the requirement.
        expect(
            spurConfigSchema.safeParse({ server: { mcp: { enabled: true, allowUnauthenticated: true } } }).success,
        ).toBe(false);
        expect(
            spurConfigSchema.safeParse({
                server: { auth: { tokenEnv: 'SPUR_OPERATOR_TOKEN' }, mcp: { enabled: true }, a2a: { enabled: true } },
            }).success,
        ).toBe(true);
    });
});
