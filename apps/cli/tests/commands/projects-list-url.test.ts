import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setGatewayProbeForTests } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../src/index';

/** K4 R7: `projects list` resolves gateway URLs and reports derived prefix collisions. */
describe('spur projects list --url (K4 R7)', () => {
    let tempDir: string;
    let projectsFile: string;
    let out: string[];

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-projects-url-'));
        projectsFile = join(tempDir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        // A gateway running on this machine must not decide the URL column.
        setGatewayProbeForTests(async () => false);
        out = [];
    });

    afterEach(() => {
        setGatewayProbeForTests(undefined);
        removeEnvVar('SPUR_PROJECTS_FILE');
        if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
    });

    async function seed(projects: Array<Record<string, unknown>>): Promise<void> {
        // `list()` purges entries whose project directory is gone, so every local path must exist.
        for (const project of projects) {
            const path = project.path;
            if (typeof path === 'string' && path.startsWith(tempDir)) mkdirSync(path, { recursive: true });
        }
        writeFileSync(projectsFile, JSON.stringify({ schema_version: 1, projects }, null, 2), 'utf8');
    }

    async function list(args: string[] = []): Promise<number> {
        return main(['projects', 'list', ...args], {
            cwd: tempDir,
            output: {
                write: (chunk: string) => {
                    out.push(chunk);
                },
                error: (chunk: string) => {
                    out.push(chunk);
                },
            },
        });
    }

    it('adds prefix and url to the JSON rows', async () => {
        await seed([
            { name: 'kk', path: join(tempDir, 'kk'), host: 'localhost', port: 0, prefix: '/kk' },
            { name: 'remote', path: '/srv/remote', host: '192.168.87.27', port: 3003 },
        ]);
        // URL identity stays canonical even when the gateway is unavailable; availability is separate.
        expect(await list(['--json'])).toBe(0);
        const parsed = JSON.parse(out.join('')) as {
            gateway: { running: boolean };
            projects: Array<{ name: string; prefix: string | null; url: string }>;
        };
        const local = parsed.projects.find((p) => p.name === 'kk');
        const remote = parsed.projects.find((p) => p.name === 'remote');
        expect(parsed.gateway.running).toBe(false);
        expect(local?.prefix).toBe('/kk');
        expect(local?.url).toBe('http://localhost:3000/kk/board');
        expect(remote?.prefix).toBeNull();
        expect(remote?.url).toBe('http://192.168.87.27:3003/board');
    });

    it('uses localhost rather than the IPv4 literal when the gateway answers', async () => {
        setGatewayProbeForTests(async () => true);
        await seed([{ name: 'kk', path: join(tempDir, 'kk'), host: 'localhost', port: 0, prefix: '/kk' }]);
        expect(await list(['--json'])).toBe(0);
        const parsed = JSON.parse(out.join('')) as {
            gateway: { running: boolean };
            projects: Array<{ url: string }>;
        };
        expect(parsed.gateway.running).toBe(true);
        expect(parsed.projects[0]?.url).toBe('http://localhost:3000/kk/board');
    });

    it('names the route instead of a port-0 url, and the collision remedy (Q R5/R6)', async () => {
        await seed([
            { name: 'kk', path: join(tempDir, 'a'), host: 'localhost', port: 0 },
            { name: 'KK', path: join(tempDir, 'b'), host: 'localhost', port: 0 },
        ]);
        expect(await list()).toBe(0);
        const text = out.join('');
        // A stopped local entry still has a canonical route; availability is reported separately.
        expect(text).not.toContain(':0/board');
        expect(text).toContain('url: http://localhost:3000/kk/board');
        expect(text).toContain('Gateway: http://localhost:3000 [UNAVAILABLE]');
        expect(text).toContain('Prefix /kk is claimed by "kk" and "KK"');
        expect(text).toContain('--prefix /<other>');
    });

    it('merges imported peer projects at read time in JSON and text (G93 1709 R3)', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-projects-imported-home-'));
        const prevHome = getEnvVar('HOME');
        try {
            mkdirSync(join(home, '.config', 'spur'), { recursive: true });
            const peerStore = {
                schemaVersion: 1,
                peers: [
                    {
                        id: 'PEER-A',
                        name: 'alpha-peer',
                        host: '10.0.0.2',
                        port: 4100,
                        certificate: 'CERT',
                        outboundToken: 'tok',
                        scopes: ['mcp:read'],
                        status: 'active',
                        pairedAt: '2026-12-24T00:00:00.000Z',
                        inventory: {
                            projects: [
                                {
                                    name: 'proj',
                                    prefix: '/proj',
                                    description: 'peer project',
                                    state: 'running',
                                },
                            ],
                            members: [],
                        },
                        sync: { consecutiveFailures: 0, available: true },
                    },
                    {
                        id: 'PEER-B',
                        name: 'beta-peer',
                        host: '10.0.0.3',
                        port: 4200,
                        certificate: 'CERT',
                        outboundToken: 'tok',
                        scopes: ['mcp:read'],
                        status: 'active',
                        pairedAt: '2026-12-24T00:00:00.000Z',
                        inventory: {
                            projects: [{ name: 'down', prefix: '/down', state: 'stopped' }],
                            members: [],
                        },
                        sync: { consecutiveFailures: 1, available: false },
                    },
                ],
                pending: [],
            };
            writeFileSync(join(home, '.config', 'spur', 'peers.json'), JSON.stringify(peerStore, null, 2), {
                mode: 0o600,
            });
            setEnvVar('HOME', home);
            removeEnvVar('SPUR_PEERS_FILE');
            writeFileSync(projectsFile, JSON.stringify({ schema_version: 1, projects: [] }), 'utf8');

            expect(await list(['--json'])).toBe(0);
            const parsed = JSON.parse(out.join('')) as {
                projects: Array<{
                    name: string;
                    path: string | null;
                    imported?: boolean;
                    available?: boolean;
                    origin?: string;
                    prefix: string;
                    url: string;
                    unavailableReason?: string;
                    description?: string;
                }>;
            };
            expect(parsed.projects).toHaveLength(2);
            const available = parsed.projects.find((p) => p.name === 'alpha-peer-proj');
            expect(available).toMatchObject({
                path: null,
                imported: true,
                origin: 'alpha-peer',
                available: true,
                prefix: '/alpha-peer-proj',
                url: 'http://localhost:3000/alpha-peer-proj/board',
                description: 'peer project',
            });
            expect(available?.unavailableReason).toBeUndefined();
            const unavailable = parsed.projects.find((p) => p.name === 'beta-peer-down');
            expect(unavailable).toMatchObject({
                imported: true,
                origin: 'beta-peer',
                available: false,
                unavailableReason: 'peer-unavailable',
            });
            expect(unavailable?.description).toBeUndefined();

            out = [];
            expect(await list()).toBe(0);
            const text = out.join('');
            expect(text).toContain('- alpha-peer-proj (imported from alpha-peer) [AVAILABLE]');
            expect(text).toContain('    prefix: /alpha-peer-proj');
            expect(text).toContain('    url: http://localhost:3000/alpha-peer-proj/board');
            expect(text).toContain('- beta-peer-down (imported from beta-peer) [UNAVAILABLE]');
            expect(text).toContain('    prefix: /beta-peer-down');
        } finally {
            if (prevHome === undefined) removeEnvVar('HOME');
            else setEnvVar('HOME', prevHome);
            if (existsSync(home)) rmSync(home, { recursive: true, force: true });
        }
    });
});
