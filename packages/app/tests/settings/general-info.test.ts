import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { collectEnvVars, collectGeneralInfo, probeToolVersions } from '../../src/settings/general-info';

const dirs: string[] = [];
const originalPath = getEnvVar('PATH');

function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-general-info-'));
    dirs.push(dir);
    return dir;
}

/** Write an executable fake tool script into a bin dir and prepend it to PATH. */
function fakeTool(name: string, body: string): string {
    const bin = tempDir();
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    setEnvVar('PATH', `${bin}:${originalPath ?? ''}`);
    return file;
}

afterEach(() => {
    if (originalPath === undefined) removeEnvVar('PATH');
    else setEnvVar('PATH', originalPath);
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('probeToolVersions', () => {
    test('parses the first semver and flags a version below the minimum as outdated', async () => {
        fakeTool('oldtool', 'echo "oldtool version 1.2.3 (build 99)"');
        const rows = await probeToolVersions(
            [
                { name: 'oldtool', role: 'required', minimum: '2.0.0' },
                { name: 'definitely-not-on-path-tool', role: 'optional' },
            ],
            // Parsing is under test here, not the deadline: a loaded host can take seconds to spawn.
            { perToolMs: 15_000, totalMs: 15_000 },
        );
        const old = rows.find((row) => row.name === 'oldtool');
        expect(old?.state).toBe('outdated');
        expect(old?.version).toBe('1.2.3');
        expect(old?.fix).toContain('upgrade oldtool');
        const missing = rows.find((row) => row.name === 'definitely-not-on-path-tool');
        expect(missing?.state).toBe('missing');
        expect(missing?.fix).toContain('install definitely-not-on-path-tool');
    });

    test('a probe that hangs past the deadline reports unavailable, never blocks', async () => {
        fakeTool('slowtool', 'sleep 3');
        const started = Date.now();
        const rows = await probeToolVersions([{ name: 'slowtool', role: 'required' }], {
            perToolMs: 100,
            totalMs: 50,
        });
        const elapsed = Date.now() - started;
        expect(rows[0]?.state).toBe('unavailable');
        expect(elapsed).toBeLessThan(2000);
    });
});

const stubProbe = async (tools: readonly { name: string; role: 'required' | 'optional'; minimum?: string }[]) =>
    tools.map((tool) => ({
        name: tool.name,
        role: tool.role,
        state: 'ready' as const,
        version: '9.9.9',
        minimum: tool.minimum ?? null,
        path: `/bin/${tool.name}`,
        fix: null,
    }));

describe('collectGeneralInfo', () => {
    test('returns runtime fields, injected dependencies, and env rows with secrets stripped', async () => {
        const cwd = tempDir();
        const result = await collectGeneralInfo({
            cwd,
            env: { SPUR_MCP_TOKEN: 'super-secret-token', SPUR_MCP_AUTH_ENV: 'SPUR_MCP_TOKEN', PORT: '4321' },
            probe: async (tools) =>
                tools.map((tool) => ({
                    name: tool.name,
                    role: tool.role,
                    state: 'ready' as const,
                    version: '9.9.9',
                    minimum: tool.minimum ?? null,
                    path: `/bin/${tool.name}`,
                    fix: null,
                })),
        });
        expect(result.runtime.map((field) => field.label)).toEqual([
            'Spur version',
            'Install mode',
            'Runtime',
            'Backend started',
            'Database target',
        ]);
        expect(result.paths?.find((field) => field.label === 'Project root')?.path).toBe(cwd);
        expect(result.dependencies.map((row) => row.name)).toEqual(['git', 'bun', 'rg', 'sg', 'zg', 'superskill']);

        const byName = new Map(result.envVars.map((envVar) => [envVar.name, envVar]));
        expect(byName.get('SPUR_MCP_TOKEN')).toMatchObject({
            set: true,
            secret: true,
            value: null,
            length: 'super-secret-token'.length,
            origin: 'process',
        });
        expect(byName.get('SPUR_MCP_AUTH_ENV')).toMatchObject({ secret: false, value: 'SPUR_MCP_TOKEN' });
        expect(byName.get('PORT')).toMatchObject({ set: true, secret: false, value: '4321', length: null });
        expect(byName.get('HOST')).toMatchObject({ set: false, value: null, origin: null, default: 'localhost' });
    });

    test('collectEnvVars marks a token-named variable secret even without a registry secret flag', () => {
        const rows = collectEnvVars({ SPUR_MCP_TOKEN: 'abc12345' });
        const token = rows.find((row) => row.name === 'SPUR_MCP_TOKEN');
        expect(token?.secret).toBe(true);
        expect(token?.value).toBeNull();
    });

    test('falls back to env and then the default database path', async () => {
        const cwd = tempDir();
        const fromEnv = await collectGeneralInfo({
            cwd,
            env: { DATABASE_URL: '.spur/env.db' },
            probe: stubProbe,
        });
        expect(fromEnv.runtime.find((field) => field.label === 'Database target')?.value).toBe(
            join(cwd, '.spur/env.db'),
        );
        const fromDefault = await collectGeneralInfo({ cwd, env: {}, probe: stubProbe });
        expect(fromDefault.runtime.find((field) => field.label === 'Database target')?.value).toBe(
            join(cwd, '.spur/spur.db'),
        );
        expect(fromDefault.paths?.find((row) => row.label === 'Project database')?.path).toBe(
            join(cwd, '.spur/spur.db'),
        );
    });

    test('uses the explicit database target over env and default', async () => {
        const cwd = tempDir();
        const target = join(cwd, '.spur', 'custom.db');
        const result = await collectGeneralInfo({
            cwd,
            env: { DATABASE_URL: join(cwd, '.spur', 'env.db') },
            probe: stubProbe,
            databaseTarget: target,
        });
        expect(result.runtime.find((field) => field.label === 'Database target')?.value).toBe(target);
        expect(result.paths?.find((row) => row.label === 'Project database')?.path).toBe(target);
    });

    test('resolves a relative database target against the project root', async () => {
        const cwd = tempDir();
        const result = await collectGeneralInfo({
            cwd,
            env: {},
            probe: stubProbe,
            databaseTarget: '.spur/alt.db',
        });
        expect(result.runtime.find((field) => field.label === 'Database target')?.value).toBe(
            join(cwd, '.spur/alt.db'),
        );
    });

    test('shows an in-memory database target without inventing a filesystem path', async () => {
        const cwd = tempDir();
        const result = await collectGeneralInfo({ cwd, env: {}, probe: stubProbe, databaseTarget: ':memory:' });
        expect(result.runtime.find((field) => field.label === 'Database target')?.value).toBe('in-memory');
        expect(result.paths?.some((row) => row.label === 'Project database')).toBe(false);
    });

    test('shows only the non-file database target kind, never credential-bearing URLs', async () => {
        const cwd = tempDir();
        const result = await collectGeneralInfo({
            cwd,
            env: {},
            probe: stubProbe,
            databaseTarget: 'postgres://user:supersecret@db.internal/spur',
        });
        expect(result.runtime.find((field) => field.label === 'Database target')?.value).toBe('postgres (non-file)');
        expect(result.paths?.some((row) => row.label === 'Project database')).toBe(false);
        expect(JSON.stringify(result)).not.toContain('supersecret');
    });

    test('marks a configured credential name secret even when the registered name looks ordinary', () => {
        const rows = collectEnvVars({ SPUR_MCP_NAMESPACE: 'secret-value-1', SPUR_A2A_AUTH_ENV: 'SPUR_MCP_NAMESPACE' }, [
            'SPUR_MCP_NAMESPACE',
        ]);
        expect(rows.find((row) => row.name === 'SPUR_MCP_NAMESPACE')).toMatchObject({ secret: true, value: null });
        expect(rows.find((row) => row.name === 'SPUR_A2A_AUTH_ENV')).toMatchObject({
            secret: false,
            value: 'SPUR_MCP_NAMESPACE',
        });
    });
});
