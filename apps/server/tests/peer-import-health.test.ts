import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectRegistry, writePeersFile } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { Hono } from 'hono';
import type { ServerContext } from '../src/context';
import { healthModule } from '../src/modules/health';

/** G93 1709 R3: Board project listing merges imported peer projects with origin; lifecycle is 409. */
describe('healthModule imported peer project projection (G93 1709)', () => {
    let tempDir: string;
    let homeDir: string;
    let projectsFile: string;
    let originalHome: string | undefined;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-health-import-'));
        homeDir = join(tempDir, 'home');
        mkdirSync(homeDir, { recursive: true });
        projectsFile = join(tempDir, 'projects.json');
        originalHome = getEnvVar('HOME');
        setEnvVar('HOME', homeDir);
        removeEnvVar('SPUR_PEERS_FILE');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
    });

    afterEach(() => {
        removeEnvVar('SPUR_PROJECTS_FILE');
        removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        if (originalHome === undefined) removeEnvVar('HOME');
        else setEnvVar('HOME', originalHome);
        if (tempDir.length > 0) rmSync(tempDir, { recursive: true, force: true });
    });

    test('/api/projects merges imported aliases with origin and local declarations win', async () => {
        const env = { HOME: homeDir };
        writePeersFile(env, {
            schemaVersion: 1,
            peers: [
                {
                    id: 'PEER',
                    name: 'beta-peer',
                    host: '127.0.0.1',
                    port: 4444,
                    certificate: 'CERT',
                    outboundToken: 'SECRET-TOKEN',
                    scopes: ['api', 'mcp:read'],
                    status: 'active',
                    pairedAt: new Date().toISOString(),
                    inventory: {
                        projects: [
                            { name: 'alpha', prefix: '/alpha', state: 'running' },
                            { name: 'beta', prefix: '/beta', state: 'stopped' },
                        ],
                        members: [],
                    },
                    sync: { consecutiveFailures: 0, available: true },
                },
            ],
            pending: [],
        });
        const registry = new ProjectRegistry(projectsFile);
        const localPath = join(tempDir, 'local-project');
        mkdirSync(localPath, { recursive: true });
        // A hand-written declaration occupies the alias route `/beta-peer-alpha`: it wins the conflict.
        await registry.upsert({ name: 'beta-peer-alpha', path: localPath, port: 0, prefix: '/beta-peer-alpha' });

        const app = new Hono();
        healthModule.mount(app, { cwd: localPath } as ServerContext);
        const response = await app.request('/api/projects');
        expect(response.status).toBe(200);
        const text = await response.text();
        const body = JSON.parse(text) as {
            projects: Array<{
                name: string;
                prefix: string | null;
                imported?: boolean;
                origin?: string;
                available?: boolean;
                path: string;
            }>;
        };
        const imported = body.projects.filter((row) => row.imported === true);
        expect(imported.map((row) => row.name)).toEqual(['beta-peer-beta']);
        expect(imported[0]?.origin).toBe('beta-peer');
        expect(imported[0]?.prefix).toBe('/beta-peer-beta');
        expect(imported[0]?.available).toBe(true);
        const local = body.projects.find((row) => row.imported !== true);
        expect(local?.name).toBe('beta-peer-alpha');
        expect(local?.prefix).toBe('/beta-peer-alpha');
        // No peer path or credential is exposed by the listing.
        expect(text).not.toContain('SECRET-TOKEN');
        expect(text).not.toContain('CERT');
        expect(text).not.toContain(join(tempDir, 'projects', 'alpha'));

        // Lifecycle actions on an imported project answer 409 naming the peer, never touching the registry.
        const startResponse = await app.request('/api/projects/start', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'beta-peer-beta' }),
        });
        expect(startResponse.status).toBe(409);
        const startBody = (await startResponse.json()) as { code: string; error: string };
        expect(startBody.code).toBe('IMPORTED_PROJECT');
        expect(startBody.error).toContain('beta-peer');
    });
});
