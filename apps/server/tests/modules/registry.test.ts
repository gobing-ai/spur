import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { builtins, registerModules } from '../../src/modules/registry';

describe('module registry', () => {
    test('builtins includes health, task, feature, events, jobs, processes, integrations, a2a and mcp modules', () => {
        const names = builtins.map((m) => m.name);
        expect(names).toEqual([
            'health',
            'session',
            'board',
            'task',
            'feature',
            'events',
            'jobs',
            'processes',
            'observability',
            'runs',
            'history',
            'commands',
            'database',
            // Integrations status/usage (feature A82): registered unconditionally, because "off" is
            // an answer the Board must be able to show.
            'integrations',
            // A2A listener (feature G9): mounted last and inert unless enabled.
            'a2a',
            // Embedded MCP endpoint (feature B9): inert unless `server.mcp.enabled` is on.
            'mcp',
        ]);
    });

    test('registerModules mounts all builtins without throwing', () => {
        const app = new Hono();
        expect(() => registerModules(app, undefined, builtins)).not.toThrow();
    });

    test('taskModule is a ServerModule with name "task"', () => {
        const taskMod = builtins.find((m) => m.name === 'task');
        expect(taskMod).toBeDefined();
        expect(taskMod?.name).toBe('task');
    });

    test('featureModule is a ServerModule with name "feature"', () => {
        const featMod = builtins.find((m) => m.name === 'feature');
        expect(featMod).toBeDefined();
        expect(featMod?.name).toBe('feature');
    });

    test('commandsModule is a ServerModule with name "commands"', () => {
        const cmdMod = builtins.find((m) => m.name === 'commands');
        expect(cmdMod).toBeDefined();
        expect(cmdMod?.name).toBe('commands');
    });
});
