import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { collectEffectiveConfig } from '../../src/settings/effective-config';

const dirs: string[] = [];
const originalHome = getEnvVar('HOME');
const originalSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');

function tempDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
}

function writeGlobal(home: string, yaml: string): void {
    mkdirSync(join(home, '.config', 'spur'), { recursive: true });
    writeFileSync(join(home, '.config', 'spur', 'config.yaml'), yaml);
}

function writeProject(cwd: string, yaml: string): void {
    mkdirSync(join(cwd, '.spur'), { recursive: true });
    writeFileSync(join(cwd, '.spur', 'config.yaml'), yaml);
}

function isolate(home: string): void {
    setEnvVar('HOME', home);
    removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
}

afterEach(() => {
    if (originalHome === undefined) removeEnvVar('HOME');
    else setEnvVar('HOME', originalHome);
    if (originalSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', originalSkipGlobal);
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('collectEffectiveConfig', () => {
    test('attributes each key to default, global, project, or env', async () => {
        const home = tempDir('spur-effective-home-');
        const cwd = tempDir('spur-effective-project-');
        isolate(home);
        writeGlobal(home, 'name: global-name\nlogging:\n  level: warn\n');
        writeProject(cwd, 'name: project-name\n');

        const { rows } = await collectEffectiveConfig(cwd, { SPUR_GATEWAY_PORT: '4399' });
        const byKey = new Map(rows.map((row) => [row.key, row]));

        expect(byKey.get('name')).toEqual({ key: 'name', value: 'project-name', layer: 'project' });
        expect(byKey.get('logging.level')).toEqual({ key: 'logging.level', value: 'warn', layer: 'global' });
        expect(byKey.get('server.host')).toEqual({ key: 'server.host', value: 'localhost', layer: 'default' });
        expect(byKey.get('server.gateway.port')).toEqual({
            key: 'server.gateway.port',
            value: '4399',
            layer: 'env',
            envVar: 'SPUR_GATEWAY_PORT',
        });
        expect(rows.map((row) => row.key)).toEqual([...rows.map((row) => row.key)].sort());
    });

    test('global-only keys keep the global layer and unset env falls back to the file layer', async () => {
        const home = tempDir('spur-effective-home-');
        const cwd = tempDir('spur-effective-project-');
        isolate(home);
        writeGlobal(home, 'name: global-name\nserver:\n  gateway:\n    port: 4100\n');

        const { rows } = await collectEffectiveConfig(cwd, {});
        const byKey = new Map(rows.map((row) => [row.key, row]));

        expect(byKey.get('name')).toEqual({ key: 'name', value: 'global-name', layer: 'global' });
        expect(byKey.get('server.gateway.port')).toEqual({
            key: 'server.gateway.port',
            value: '4100',
            layer: 'global',
        });
    });

    test('flattens keyed arrays and renders plain arrays as compact JSON', async () => {
        const home = tempDir('spur-effective-home-');
        const cwd = tempDir('spur-effective-project-');
        isolate(home);
        writeProject(
            cwd,
            [
                'agent:',
                '  executors:',
                '    - name: claude',
                '      agent: claude-code',
                'rules:',
                '  paths:',
                '    - rules/a.yaml',
                '    - rules/b.yaml',
                '',
            ].join('\n'),
        );

        const { rows } = await collectEffectiveConfig(cwd, {});
        const byKey = new Map(rows.map((row) => [row.key, row]));

        expect(byKey.get('agent.executors[claude].agent')).toEqual({
            key: 'agent.executors[claude].agent',
            value: 'claude-code',
            layer: 'project',
        });
        expect(byKey.get('rules.paths')).toEqual({
            key: 'rules.paths',
            value: '["rules/a.yaml","rules/b.yaml"]',
            layer: 'project',
        });
    });
});
