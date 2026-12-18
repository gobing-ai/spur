import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSpurConfig, type ProjectEntry, projectEntrySchema } from '@gobing-ai/spur-config/loader';
import { startGateway } from '../src/gateway';

/** Empty routing table: the gateway answers its own root paths, which is all this test needs. */
const deps = {
    listProjects: async () => [],
    ensureUpstream: async () => 0,
    port: 0,
};

function entry(name: string, path: string): ProjectEntry {
    return projectEntrySchema.parse({ name, path });
}

/** A throwaway project whose only config is the `bootstrap.scheduler` block under test. */
function scheduledProject(name: string, enabled: boolean): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-gateway-warm-'));
    mkdirSync(join(root, '.spur'));
    writeFileSync(
        join(root, '.spur', 'config.yaml'),
        [
            'bootstrap:',
            '  scheduler:',
            `    enabled: ${enabled}`,
            '    jobs:',
            `      - name: ${name}`,
            '        cron: "30 2 * * *"',
            '        command: echo hi',
            '',
        ].join('\n'),
    );
    return root;
}

/** Poll until `condition` holds: the warm is fire-and-forget, so the listener exposes no promise. */
async function until(condition: () => boolean): Promise<void> {
    for (let i = 0; i < 400 && !condition(); i++) await Bun.sleep(5);
    expect(condition()).toBe(true);
}

describe('startGateway', () => {
    test('serves the gateway handler and refuses a port another process owns', async () => {
        const handle = startGateway({ port: 0, host: '127.0.0.1', deps: { ...deps, port: 0 } });
        // 1615: a scheduled project behind the refused listener — the clash must bind-fail before
        // the warm reads the registry or starts a single serve.
        let listed = 0;
        let ensured = 0;
        try {
            const health = await fetch(`${handle.url}/api/health`);
            expect(health.status).toBe(200);
            const body = (await health.json()) as { gateway: boolean };
            expect(body.gateway).toBe(true);

            expect(() =>
                startGateway({
                    port: handle.port,
                    host: '127.0.0.1',
                    deps: {
                        port: 0,
                        listProjects: async () => {
                            listed++;
                            return [entry('scheduled', '/tmp/scheduled')];
                        },
                        loadProjectConfig: async () => ({}),
                        ensureUpstream: async () => {
                            ensured++;
                            return 1;
                        },
                    },
                }),
            ).toThrow(`Gateway port ${handle.port} is already in use by another process`);

            await Bun.sleep(20);
            expect([listed, ensured]).toEqual([0, 0]);
        } finally {
            handle.stop();
        }
    });

    test('warms a scheduled local project once the listener is bound and leaves a disabled one lazy', async () => {
        const scheduled = scheduledProject('scheduled', true);
        const disabled = scheduledProject('disabled', false);
        const warmed: string[] = [];
        const loaded: string[] = [];
        const handle = startGateway({
            port: 0,
            host: '127.0.0.1',
            deps: {
                port: 0,
                listProjects: async () => [entry('scheduled', scheduled), entry('disabled', disabled)],
                // The real loader: this proves `bootstrap.scheduler` survives loadSpurConfig (1615 R1).
                loadProjectConfig: async (root) => {
                    loaded.push(root);
                    return loadSpurConfig(root);
                },
                ensureUpstream: async (e) => {
                    warmed.push(e.name);
                    return 1;
                },
            },
        });
        try {
            expect((await fetch(`${handle.url}/api/health`)).status).toBe(200);
            await until(() => loaded.length === 2 && warmed.length === 1);
            await Bun.sleep(20);

            expect(warmed).toEqual(['scheduled']);
        } finally {
            handle.stop();
            rmSync(scheduled, { recursive: true, force: true });
            rmSync(disabled, { recursive: true, force: true });
        }
    });
});
