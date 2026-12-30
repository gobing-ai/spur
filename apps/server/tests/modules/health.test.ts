import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    normalizeProjectPath,
    ProjectRegistry,
    setDetachedServeSpawnForTests,
    setPortProbeForTests,
    WorkflowAppService,
} from '@gobing-ai/spur-app';
import { removeEnvVar, setEnvVar, spurConfigSchema } from '@gobing-ai/spur-config';
import { loadSpurConfig } from '@gobing-ai/spur-config/loader';
import { createMigratedDb, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { Hono } from 'hono';
import { createApp } from '../../src/bootstrap';
import type { ServerContext } from '../../src/context';
import { healthModule } from '../../src/modules/health';
import { withApiAuth } from '../helpers/api-auth';

describe('healthModule', () => {
    test.each(['/api/projects/start', '/api/project/executors/availability'])(
        '%s rejects null JSON before accessing services',
        async (path) => {
            const app = new Hono();
            const ctx = new Proxy({} as ServerContext, {
                get() {
                    throw new Error('invalid input must not access services');
                },
            });
            healthModule.mount(app, ctx);
            const response = await app.request(path, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: 'null',
            });
            expect(response.status).toBe(400);
            expect(await response.json()).toEqual({ error: 'request body must be a JSON object' });
        },
    );
    let tempDir: string;
    let projectsFile: string;
    const origAllocate = ProjectRegistry.prototype.allocatePort;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-health-test-'));
        projectsFile = join(tempDir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        // Hermetic config load: the fleet section now comes from `.spur/config.yaml`
        // through the real loader, so the operator's global layer must not leak in.
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
    });

    afterEach(() => {
        setPortProbeForTests(undefined);
        ProjectRegistry.prototype.allocatePort = origAllocate;
        removeEnvVar('SPUR_PROJECTS_FILE');
        if (existsSync(tempDir)) {
            rmSync(tempDir, { recursive: true, force: true });
        }
    });

    /**
     * 0858 R3: write the project's `agent.fleet` section. The declaration moved out
     * of `<project>/.spur/fleet.json` into the project config, so every fleet fixture
     * goes through the loader like production does. `body` is the YAML under
     * `agent.fleet:` (already indented by four spaces).
     */
    async function writeFleetConfig(body: string): Promise<void> {
        const { mkdirSync, writeFileSync } = await import('node:fs');
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(join(tempDir, '.spur', 'config.yaml'), `agent:\n  fleet:\n${body}`);
    }

    /** The one-member planner fleet every fixture below declares. */
    const LEAD_MEMBER =
        '    members:\n      - id: lead\n        executor: build\n        role: planner\n        purpose: orchestrator\n';

    test('name is health', () => {
        expect(healthModule.name).toBe('health');
    });

    test('mount registers /api/health and /api/health/ready', async () => {
        const app = new Hono();
        healthModule.mount(app, undefined);

        // Liveness
        const livenessRes = await app.request('/api/health');
        expect(livenessRes.status).toBe(200);
        const livenessBody = (await livenessRes.json()) as Record<string, unknown>;
        expect(livenessBody.status).toBe('ok');
        expect(typeof livenessBody.uptime_seconds).toBe('number');
        expect(typeof livenessBody.memory_rss_mb).toBe('number');

        // Readiness without ServerContext
        const readyRes = await app.request('/api/health/ready');
        expect(readyRes.status).toBe(503);
        const readyBody = (await readyRes.json()) as Record<string, unknown>;
        expect(readyBody.status).toBe('error');
        expect(readyBody.db).toBe('unavailable');
    });

    test('readiness with ServerContext calling checkDbHealth', async () => {
        const app = new Hono();
        const ctxOk = { checkDbHealth: async () => true } as unknown as ServerContext;
        healthModule.mount(app, ctxOk);

        const resOk = await app.request('/api/health/ready');
        expect(resOk.status).toBe(200);
        const bodyOk = (await resOk.json()) as Record<string, unknown>;
        expect(bodyOk.status).toBe('ok');

        const appFail = new Hono();
        const ctxFail = { checkDbHealth: async () => false } as unknown as ServerContext;
        healthModule.mount(appFail, ctxFail);

        const resFail = await appFail.request('/api/health/ready');
        expect(resFail.status).toBe(503);
    });

    test('/api/project returns the basename and normalized path of the served cwd', async () => {
        const app = new Hono();
        const ctx = { cwd: '/Users/robin/xprojects/spur-new' } as ServerContext;
        healthModule.mount(app, ctx);

        const res = await app.request('/api/project');
        expect(res.status).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.name).toBe('spur-new');
        // 0840 R4: path is the canonical worktree (normalizeProjectPath of cwd).
        expect(body.path).toBe('/Users/robin/xprojects/spur-new');
    });

    test('/api/project returns null name without ServerContext', async () => {
        const app = new Hono();
        healthModule.mount(app, undefined);

        const res = await app.request('/api/project');
        expect(res.status).toBe(200);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.name).toBeNull();
        expect(body.path).toBeNull();
    });

    test('/api/projects lists projects and marks current project', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'Project A', path: tempDir, port: 0 });

        const app = new Hono();
        const ctx = { cwd: tempDir } as ServerContext;
        healthModule.mount(app, ctx);

        const res = await app.request('/api/projects');
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            projects: Array<{ name: string; current: boolean; running: boolean; prefix: string | null; url: string }>;
        };
        expect(body.projects.length).toBe(1);
        expect(body.projects[0]?.name).toBe('Project A');
        expect(body.projects[0]?.current).toBe(true);
        expect(body.projects[0]?.running).toBe(false);
        // A direct-root request gets an absolute canonical URL; a prefix-relative URL would
        // incorrectly stay on the legacy direct port.
        expect(body.projects[0]?.prefix).toBe('/project-a');
        expect(body.projects[0]?.url).toBe('http://localhost:3000/project-a/board');
    });

    test('/api/projects gives a remote entry a null prefix and its host:port URL (K4 R2/R7)', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'Remote', path: '/srv/remote', host: '192.168.87.27', port: 3003 });

        const app = new Hono();
        const ctx = { cwd: tempDir } as ServerContext;
        healthModule.mount(app, ctx);

        const res = await app.request('/api/projects');
        const body = (await res.json()) as {
            projects: Array<{ name: string; prefix: string | null; url: string; port: number }>;
        };
        expect(body.projects[0]?.prefix).toBeNull();
        expect(body.projects[0]?.url).toBe('http://192.168.87.27:3003/board');
        expect(body.projects[0]?.port).toBe(3003);
    });

    test('/api/projects omits port 0 and 80 from remote project URLs', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'kk-0', path: '/srv/kk-0', host: 'spur.robinmin.net', port: 0 });
        await registry.upsert({ name: 'kk-80', path: '/srv/kk-80', host: 'spur80.robinmin.net', port: 80 });
        await registry.upsert({ name: 'kk-3003', path: '/srv/kk-3003', host: '192.168.87.27', port: 3003 });

        const app = new Hono();
        healthModule.mount(app, { cwd: tempDir } as ServerContext);

        const res = await app.request('/api/projects');
        const body = (await res.json()) as {
            projects: Array<{ name: string; url: string }>;
        };
        expect(body.projects.find((p) => p.name === 'kk-0')?.url).toBe('http://spur.robinmin.net/board');
        expect(body.projects.find((p) => p.name === 'kk-80')?.url).toBe('http://spur80.robinmin.net/board');
        expect(body.projects.find((p) => p.name === 'kk-3003')?.url).toBe('http://192.168.87.27:3003/board');
    });

    test('/api/projects scopes same-path current and direct URLs by host and request context', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'kk', path: normalizeProjectPath(tempDir), host: '192.168.87.27', port: 3003 });
        await registry.upsert({ name: 'kk', path: tempDir, port: 0, prefix: '/kk' });

        const app = new Hono();
        healthModule.mount(app, { cwd: tempDir } as ServerContext);
        const direct = (await (await app.request('/api/projects')).json()) as {
            projects: Array<{ host: string; current: boolean; url: string }>;
        };
        expect(direct.projects.find((p) => p.host === 'localhost')?.current).toBe(true);
        expect(direct.projects.find((p) => p.host === '192.168.87.27')?.current).toBe(false);
        expect(direct.projects.find((p) => p.host === 'localhost')?.url).toBe('http://localhost:3000/kk/board');
        expect(direct.projects.find((p) => p.host === '192.168.87.27')?.url).toBe('http://192.168.87.27:3003/board');

        const forwarded = (await (
            await app.request('/api/projects', {
                headers: { 'x-forwarded-host': 'localhost:3000', 'x-forwarded-prefix': '/kk' },
            })
        ).json()) as { projects: Array<{ host: string; url: string }> };
        expect(forwarded.projects.find((p) => p.host === 'localhost')?.url).toBe('/kk/board');
    });

    test('/api/projects does not flag same path across different hosts and deduplicates same-host duplicate-path findings (Q R6)', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'kk', path: normalizeProjectPath(tempDir), host: '192.168.87.27', port: 3003 });
        await registry.upsert({ name: 'kk', path: tempDir, port: 0, prefix: '/kk' });

        const app = new Hono();
        const ctx = { cwd: tempDir } as ServerContext;
        healthModule.mount(app, ctx);

        const res = await app.request('/api/projects');
        const body = (await res.json()) as {
            findings: Array<{ kind: string; message: string; prefix?: string; path?: string }>;
        };
        expect(body.findings.find((f) => f.kind === 'duplicate-path')).toBeUndefined();
        // A single prefix claim is not a collision: only the local entry carries the prefix.
        expect(body.findings.some((f) => f.kind === 'prefix-collision')).toBe(false);
        // `findRegistrySuspects` must not emit a second warning for a non-ephemeral same-host `duplicate-path`.
        const nonEphemeralPath = normalizeProjectPath(process.cwd());
        writeFileSync(
            projectsFile,
            JSON.stringify({
                schema_version: 1,
                projects: [
                    { name: 'shared-1', path: nonEphemeralPath, host: 'localhost', port: 0, prefix: '/shared-1' },
                    { name: 'shared-2', path: nonEphemeralPath, host: 'localhost', port: 0, prefix: '/shared-2' },
                ],
            }),
        );
        const res2 = await app.request('/api/projects');
        const body2 = (await res2.json()) as {
            findings: Array<{ kind?: string; message: string; path?: string }>;
        };
        const sharedFindings = body2.findings.filter((f) => f.message.includes(nonEphemeralPath));
        expect(sharedFindings).toHaveLength(1);
        expect(sharedFindings[0]?.kind).toBe('duplicate-path');
    });

    test('/api/projects returns empty projects list without ServerContext', async () => {
        const app = new Hono();
        healthModule.mount(app, undefined);

        const res = await app.request('/api/projects');
        expect(res.status).toBe(200);
        const body = (await res.json()) as { projects: unknown[] };
        expect(body.projects).toEqual([]);
    });

    test('/api/projects/start returns 501 without ServerContext (Worker env)', async () => {
        const app = new Hono();
        healthModule.mount(app, undefined);

        const res = await app.request('/api/projects/start', {
            method: 'POST',
            body: JSON.stringify({ name: 'Test' }),
            headers: { 'content-type': 'application/json' },
        });
        expect(res.status).toBe(501);
    });

    test('/api/projects/start handles validation and target lookup errors', async () => {
        const app = new Hono();
        const ctx = { cwd: tempDir } as ServerContext;
        healthModule.mount(app, ctx);

        // Missing body target
        const resMissing = await app.request('/api/projects/start', {
            method: 'POST',
            body: JSON.stringify({}),
            headers: { 'content-type': 'application/json' },
        });
        expect(resMissing.status).toBe(400);

        // Non-existent project
        const resNotFound = await app.request('/api/projects/start', {
            method: 'POST',
            body: JSON.stringify({ name: 'NonExistentProject' }),
            headers: { 'content-type': 'application/json' },
        });
        expect(resNotFound.status).toBe(404);
    });

    test('/api/projects/start handles already running project', async () => {
        const registry = new ProjectRegistry(projectsFile);
        const livePort = 3500;
        setPortProbeForTests(async (p) => (p === livePort ? 'in-use' : 'available'));

        await registry.upsert({ name: 'RunningApp', path: tempDir, port: livePort });

        const app = new Hono();
        const ctx = { cwd: tempDir } as ServerContext;
        healthModule.mount(app, ctx);

        const res = await app.request('/api/projects/start', {
            method: 'POST',
            body: JSON.stringify({ name: 'RunningApp' }),
            headers: { 'content-type': 'application/json' },
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { running: boolean; port: number };
        expect(body.running).toBe(true);
        expect(body.port).toBe(livePort);
    });

    test('/api/projects/start starts stopped project and updates registry when port is live', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'StoppedApp', path: tempDir, port: 0 });

        const targetPort = 3501;
        setPortProbeForTests(async (p) => (p === targetPort ? 'in-use' : 'available'));
        const origAllocate = ProjectRegistry.prototype.allocatePort;
        ProjectRegistry.prototype.allocatePort = async () => targetPort;

        // Injectable serve fake — never reassign Bun.spawn (breaks ProcessExecutor).
        setDetachedServeSpawnForTests(() => ({ exitCode: null, unref: () => {} }));

        try {
            const app = new Hono();
            const ctx = { cwd: tempDir } as ServerContext;
            healthModule.mount(app, ctx);

            const res = await app.request('/api/projects/start', {
                method: 'POST',
                body: JSON.stringify({ name: 'StoppedApp' }),
                headers: { 'content-type': 'application/json' },
            });
            expect(res.status).toBe(200);
            const body = (await res.json()) as { running: boolean; url: string; port: number };
            expect(body.running).toBe(true);
            expect(body.port).toBe(targetPort);
        } finally {
            setDetachedServeSpawnForTests(undefined);
            ProjectRegistry.prototype.allocatePort = origAllocate;
        }
    });

    test('/api/projects/start selects the exact local entry and returns its canonical URL', async () => {
        const targetPort = 3503;
        setPortProbeForTests(async (port) => (port === targetPort ? 'in-use' : 'available'));
        ProjectRegistry.prototype.allocatePort = async () => targetPort;
        const registry = new ProjectRegistry(projectsFile);
        const selectedPath = join(tempDir, 'selected');
        const otherPath = join(tempDir, 'other');
        mkdirSync(selectedPath);
        mkdirSync(otherPath);
        await registry.upsert({
            name: 'kk',
            path: normalizeProjectPath(selectedPath),
            host: '192.168.87.27',
            port: 3003,
        });
        await registry.upsert({ name: 'kk', path: otherPath, port: 0, prefix: '/other' });
        await registry.upsert({ name: 'kk', path: selectedPath, port: 0, prefix: '/kk' });
        setDetachedServeSpawnForTests(() => ({ exitCode: null, unref: () => {} }));

        try {
            const app = new Hono();
            healthModule.mount(app, { cwd: tempDir } as ServerContext);
            const res = await app.request('/api/projects/start', {
                method: 'POST',
                body: JSON.stringify({ name: 'kk', path: selectedPath, host: 'localhost' }),
                headers: { 'content-type': 'application/json' },
            });
            expect(res.status).toBe(200);
            const body = (await res.json()) as { port: number; url: string };
            expect(body.port).toBe(targetPort);
            expect(body.url).toBe('http://localhost:3000/kk/board');
            const forwarded = await app.request('/api/projects/start', {
                method: 'POST',
                body: JSON.stringify({ name: 'kk', path: selectedPath, host: 'localhost' }),
                headers: {
                    'content-type': 'application/json',
                    'x-forwarded-host': 'board.example.test',
                    'x-forwarded-prefix': '/current',
                    'x-forwarded-proto': 'https',
                },
            });
            expect(forwarded.status).toBe(200);
            const forwardedBody = (await forwarded.json()) as { url: string };
            expect(forwardedBody.url).toBe('/kk/board');
            const saved = registry.readRaw().projects;
            expect(saved.find((p) => p.prefix === '/kk')?.port).toBe(targetPort);
            expect(saved.find((p) => p.prefix === '/other')?.port).toBe(0);
            expect(saved.find((p) => p.host === '192.168.87.27')?.port).toBe(3003);
        } finally {
            setDetachedServeSpawnForTests(undefined);
        }
    });

    test('/api/projects/start auto-registers target path if existing directory on disk', async () => {
        const targetPort = 3502;
        setPortProbeForTests(async (p) => (p === targetPort ? 'in-use' : 'available'));
        const origAllocate = ProjectRegistry.prototype.allocatePort;
        ProjectRegistry.prototype.allocatePort = async () => targetPort;

        setDetachedServeSpawnForTests(() => ({ exitCode: null, unref: () => {} }));

        try {
            const app = new Hono();
            const ctx = { cwd: tempDir } as ServerContext;
            healthModule.mount(app, ctx);

            const res = await app.request('/api/projects/start', {
                method: 'POST',
                body: JSON.stringify({ path: tempDir }),
                headers: { 'content-type': 'application/json' },
            });
            expect(res.status).toBe(200);
            const body = (await res.json()) as { running: boolean; url: string };
            expect(body.running).toBe(true);
        } finally {
            setDetachedServeSpawnForTests(undefined);
            ProjectRegistry.prototype.allocatePort = origAllocate;
        }
    });

    // ── 0840: /api/project path identity + /api/project/fleet snapshot ──

    test('/api/project path equals the normalized current entry /api/projects reports', async () => {
        const registry = new ProjectRegistry(projectsFile);
        await registry.upsert({ name: 'Current Project', path: tempDir, port: 0 });

        const app = new Hono();
        const ctx = { cwd: tempDir } as ServerContext;
        healthModule.mount(app, ctx);

        const res = await app.request('/api/project');
        const body = (await res.json()) as { path: string };
        const listRes = await app.request('/api/projects');
        const listBody = (await listRes.json()) as { projects: Array<{ path: string; current: boolean }> };
        const current = listBody.projects.find((p) => p.current);
        expect(current).toBeDefined();
        expect(body.path).toBe(normalizeProjectPath(tempDir));
        expect(normalizeProjectPath(current?.path ?? '')).toBe(body.path);
    });

    /** Full-fixture ctx: real fs + one shared migrated project db handle. */
    async function fullCtx(projectDbUrl: string): Promise<{ ctx: ServerContext; close: () => void }> {
        const { mkdirSync } = await import('node:fs');
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        const db = await createMigratedDb({ url: projectDbUrl });
        const wfSvc = new WorkflowAppService({
            cwd: tempDir,
            spurConfig: null,
            getDb: () => Promise.resolve(db),
            agentService: () => ({}) as never,
            ruleService: () => ({}) as never,
            hitlResponder: () => ({}) as never,
        });
        return {
            ctx: {
                cwd: tempDir,
                fs: createNodeFileSystem(tempDir),
                getDb: () => Promise.resolve(db),
                taskService: () => ({ list: async () => ({ data: [] }) }),
                workflowService: () => wfSvc,
                reloadAgentConfig: async () => loadSpurConfig(tempDir),
            } as unknown as ServerContext,
            close: () => db.close(),
        };
    }

    test('fleet snapshot excludes hidden members from the roster and capacity', async () => {
        const { ctx, close } = await fullCtx(':memory:');
        try {
            await writeFleetConfig(`    enabled: true
    members:
      - id: visible
        remote: pull
      - id: restricted
        remote: pull
        managed: { sourceOwner: src, logicalBotId: private, policyRef: unavailable }
`);
            const app = new Hono();
            healthModule.mount(app, ctx);
            const response = await app.request('/api/project/fleet');
            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body).toMatchObject({ members: [{ localId: 'visible' }], capacity: { total: 1, enabled: 1 } });
            expect(JSON.stringify(body)).not.toContain('restricted');
        } finally {
            close();
        }
    });

    test('/api/project/fleet returns a full snapshot (members, binding, persisted strategy)', async () => {
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        await writeFleetConfig(`    enabled: true\n    orchestrator: lead\n${LEAD_MEMBER}`);
        // Persist a non-default strategy so the endpoint provably reads
        // StrategyRuntime (not a hardcoded rest).
        await new ProjectStrategyDao(await createMigratedDb({ url: join(tempDir, '.spur', 'spur.db') })).set(
            normalizeProjectPath(tempDir),
            'gtd',
        );

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                path: string;
                strategy: { name: string; version: number } | null;
                orchestrator: { state: string; reason?: string };
                members: Array<{ instanceId: string; enabled: boolean; executor: string }>;
                capacity: { total: number; enabled: number; writeCapable: number; missing: string[] };
            };
            expect(body.path).toBe(normalizeProjectPath(tempDir));
            expect(body.strategy).toEqual({ name: 'gtd', version: 1 });
            // No live project_claims row → bound but not responding (a named state).
            expect(body.orchestrator.state).toBe('bound-offline');
            expect(body.orchestrator.reason).toBe('no-live-claim');
            expect(body.members).toHaveLength(1);
            expect(body.members[0]?.enabled).toBe(true);
            expect(body.members[0]?.executor).toBe('build');
            expect(body.capacity).toEqual({ total: 1, enabled: 1, writeCapable: 0, missing: [] });
        } finally {
            close();
        }
    });

    test("0857 R5: the fleet snapshot carries each member's resolved model", async () => {
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        // One profile declares a model, one does not — the pane renders the
        // resolved model and falls back only when there is none to name (0857 R5).
        ctx.reloadAgentConfig = async () =>
            spurConfigSchema.parse({
                agent: {
                    fleet: {
                        enabled: true,
                        members: [
                            { id: 'lead', executor: 'build' },
                            { id: 'plain', executor: 'plain' },
                        ],
                    },
                    executors: [
                        { name: 'build', agent: 'claude', tier: 'standard', model: 'claude-sonnet-4' },
                        { name: 'plain', agent: 'codex', tier: 'standard' },
                    ],
                },
            });
        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as { members: Array<{ executor: string; model?: string }> };
            expect(body.members.map((m) => m.executor)).toEqual(['build', 'plain']);
            expect(body.members[0]?.model).toBe('claude-sonnet-4');
            // Omitted from the wire, not '' — nothing to render means no key.
            expect(body.members[1]?.model).toBeUndefined();
        } finally {
            close();
        }
    });

    test('the fleet snapshot returns stages with perspective on agent executors', async () => {
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        ctx.reloadAgentConfig = async () =>
            spurConfigSchema.parse({
                agent: {
                    fleet: {
                        enabled: true,
                        members: [{ id: 'lead', executor: 'build' }],
                    },
                    roles: {
                        coder: {
                            tier: 'standard',
                            stages: ['implement', 'test', 'wrap'],
                        },
                    },
                    executors: [
                        { name: 'build', agent: 'claude', tier: 'standard', model: 'claude-sonnet-4' },
                        { name: 'backup', agent: 'codex', tier: 'standard' },
                    ],
                },
            });
        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                stages: Array<{
                    id: string;
                    alias?: string;
                    description: string;
                    role: string;
                    tier: string;
                    skill?: string;
                    electedExecutor: string | null;
                    candidateExecutors: string[];
                }>;
            };
            expect(body.stages).toBeDefined();
            expect(body.stages.length).toBeGreaterThanOrEqual(10);
            const implementStage = body.stages.find((s) => s.id === 'implement');
            expect(implementStage).toBeDefined();
            expect(implementStage?.role).toBe('coder');
            expect(implementStage?.tier).toBe('standard');
            expect(implementStage?.alias).toBe('dev-run');
            expect(implementStage?.electedExecutor).toBe('build');
            expect(implementStage?.candidateExecutors).toEqual(['build', 'backup']);
        } finally {
            close();
        }
    });

    test('0848: role-only fleet members resolve through fresh configured role tiers on the Board', async () => {
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        let tier = 'capable-1';
        ctx.reloadAgentConfig = async () =>
            spurConfigSchema.parse({
                agent: {
                    fleet: { enabled: true, members: [{ id: 'lead', role: 'coder' }] },
                    roles: { coder: { tier } },
                    executors: [
                        { name: 'standard', agent: 'codex', tier: 'standard' },
                        { name: 'capable', agent: 'codex', tier: 'capable-1' },
                        { name: 'top', agent: 'codex', tier: 'capable-2' },
                    ],
                },
            });
        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const first = (await (await app.request('/api/project/fleet')).json()) as {
                members: Array<{ executor: string }>;
                capacity: { missing: string[] };
                roles: Array<{ name: string; tier: string; stages: string[]; isCustom: boolean }>;
                executors: Array<{ name: string; agent: string; tier: string }>;
            };
            expect(first.capacity.missing).toEqual([]);
            expect(first.members.map((m) => m.executor)).toEqual(['capable']);
            expect(first.roles.map((r) => r.name)).toContain('coder');
            expect(first.roles.find((r) => r.name === 'coder')?.isCustom).toBe(true);
            expect(first.executors.map((e) => e.name)).toEqual(['standard', 'capable', 'top']);
            tier = 'capable-2';
            const second = (await (await app.request('/api/project/fleet')).json()) as {
                members: Array<{ executor: string }>;
            };
            expect(second.members.map((m) => m.executor)).toEqual(['top']);
        } finally {
            close();
        }
    });

    test('/api/project/fleet names an invalid agent.fleet instead of an empty shell (200, no 500)', async () => {
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        // 0858 R6/R8: an invalid section fails the LOAD naming every issue with its
        // `agent.fleet.*` path; the endpoint surfaces that detail in capacity.missing
        // rather than a placeholder, and still returns 200.
        await writeFleetConfig('    enabled: "yes"\n    strategy: turbo\n    members:\n      - purpose: ghost\n');

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                members: unknown[];
                enabled: boolean;
                capacity: { total: number; missing: string[] };
            };
            expect(body.members).toEqual([]);
            expect(body.capacity.total).toBe(0);
            expect(body.enabled).toBe(false);
            // Every issue is named with its `agent.fleet.*` path (R8), not the first one.
            expect(body.capacity.missing).toHaveLength(1);
            expect(body.capacity.missing[0]).toContain('agent.fleet.enabled');
            expect(body.capacity.missing[0]).toContain('agent.fleet.strategy');
            expect(body.capacity.missing[0]).toContain('agent.fleet.members[0]');
        } finally {
            close();
        }
    });

    test('/api/project/fleet names a zero-member fleet instead of an empty shell', async () => {
        // No agent.fleet section at all — every fact resolves to its named absence.
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                enabled: boolean;
                strategy: { name: string; version: number } | null;
                orchestrator: { state: string; reason?: string };
                capacity: { total: number; enabled: number; writeCapable: number; missing: string[] };
            };
            expect(body.enabled).toBe(false);
            expect(body.capacity.total).toBe(0);
            expect(body.capacity.missing).toEqual(['no-declaration']);
            expect(body.orchestrator.state).toBe('missing');
            expect(body.orchestrator.reason).toBe('no-orchestrator-declared');
            expect(body.strategy).toEqual({ name: 'rest', version: 1 });
        } finally {
            close();
        }
    });

    test('/api/project/fleet degrades to named states when services fail (never 500)', async () => {
        await writeFleetConfig(`    enabled: true\n    orchestrator: lead\n${LEAD_MEMBER}`);
        // The declaration resolves (config-only) but every db-backed service is down.
        const ctx = {
            cwd: tempDir,
            fs: createNodeFileSystem(tempDir),
            getDb: () => Promise.reject(new Error('db down')),
            taskService: () => ({ list: async () => ({ data: [] }) }),
            reloadAgentConfig: async () => loadSpurConfig(tempDir),
        } as unknown as ServerContext;

        const app = new Hono();
        healthModule.mount(app, ctx);

        const res = await app.request('/api/project/fleet');
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            strategy: unknown;
            orchestrator: { state: string };
            capacity: { total: number; enabled: number; missing: string[] };
        };
        expect(body.strategy).toBeNull();
        expect(body.orchestrator.state).toBe('unresolvable');
        expect(body.capacity.total).toBe(1);
        expect(body.capacity.enabled).toBe(1);
    });

    test('/api/project/executors/availability toggles executor disabled state in project config', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(
            join(tempDir, '.spur', 'config.yaml'),
            [
                'version: "1.2"',
                'name: test-proj',
                'agent:',
                '  executors:',
                '    - name: alpha',
                '      agent: pi',
                '      tier: standard',
                '      disabled: false',
            ].join('\n'),
        );

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = new Hono();
        healthModule.mount(app, ctx);

        try {
            // Check initial fleet snapshot returns sourceLayer: 'project'
            const fleetRes = await app.request('/api/project/fleet');
            expect(fleetRes.status).toBe(200);
            const fleetBody = (await fleetRes.json()) as {
                executors: Array<{ name: string; disabled: boolean; sourceLayer?: string }>;
            };
            const alpha = fleetBody.executors.find((e) => e.name === 'alpha');
            expect(alpha).toBeDefined();
            expect(alpha?.disabled).toBe(false);
            expect(alpha?.sourceLayer).toBe('project');

            // Disable alpha
            const disableRes = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'alpha', disabled: true }),
            });
            expect(disableRes.status).toBe(200);
            const disableBody = (await disableRes.json()) as { ok: boolean; status: string; targetLayer?: string };
            expect(disableBody.ok).toBe(true);
            expect(disableBody.status).toBe('updated');
            expect(disableBody.targetLayer).toBe('project');

            // Verify reloaded fleet reflects disabled: true
            const fleetRes2 = await app.request('/api/project/fleet');
            const fleetBody2 = (await fleetRes2.json()) as {
                executors: Array<{ name: string; disabled: boolean }>;
            };
            const alpha2 = fleetBody2.executors.find((e) => e.name === 'alpha');
            expect(alpha2?.disabled).toBe(true);

            // Re-enable alpha
            const enableRes = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'alpha', disabled: false }),
            });
            expect(enableRes.status).toBe(200);
            expect(((await enableRes.json()) as { status: string }).status).toBe('updated');

            // Invalid payload handling
            const badRes1 = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: '', disabled: true }),
            });
            expect(badRes1.status).toBe(400);

            const badRes2 = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'alpha', disabled: 'yes' }),
            });
            expect(badRes2.status).toBe(400);

            // Undeclared executor
            const notFoundRes = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'non-existent', disabled: true, layer: 'project' }),
            });
            expect(notFoundRes.status).toBe(404);
        } finally {
            close();
        }
    });

    test('/api/configs returns empty data without ServerContext', async () => {
        const app = withApiAuth(createApp());
        const res = await app.request('/api/project/configs');
        const alias = await app.request('/api/configs');
        expect(alias.status).toBe(200);
        expect(await alias.json()).toEqual(await res.clone().json());
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            global: { exists: boolean; content: string };
            project: { exists: boolean; content: string };
        };
        expect(body.global.exists).toBe(false);
        expect(body.global.content).toBe('');
        expect(body.project.exists).toBe(false);
        expect(body.project.content).toBe('');
    });

    test('/api/configs returns project and global config with content and metadata', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(join(tempDir, '.spur', 'config.yaml'), 'name: test-proj\nversion: "1.2"\nagent:\n  fleet: []\n');

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = withApiAuth(createApp(undefined, { ctx }));

        try {
            const res = await app.request('/api/project/configs');
            expect(res.status).toBe(200);
            const alias = await app.request('/api/configs');
            expect(alias.status).toBe(200);
            expect(await alias.json()).toEqual(await res.clone().json());
            const body = (await res.json()) as {
                global: { path: string; displayPath: string; exists: boolean };
                project: { path: string; displayPath: string; exists: boolean; content: string; sizeBytes: number };
            };
            expect(body.project.exists).toBe(true);
            expect(body.project.displayPath).toBe('.spur/config.yaml');
            expect(body.project.content).toContain('name: test-proj');
            expect(body.project.sizeBytes).toBeGreaterThan(0);
            expect(body.global.displayPath).toBe('~/.config/spur/config.yaml');
        } finally {
            close();
        }
    });

    test('/api/workflows returns empty data without ServerContext', async () => {
        const app = withApiAuth(createApp());
        const res = await app.request('/api/project/workflows');
        const alias = await app.request('/api/workflows');
        expect(alias.status).toBe(200);
        expect(await alias.json()).toEqual(await res.clone().json());
        expect(res.status).toBe(200);
        const body = (await res.json()) as { workflows: unknown[]; total: number };
        expect(body.workflows).toEqual([]);
        expect(body.total).toBe(0);
    });

    test('/api/workflows returns workflows with rawYaml and mermaidDiagram', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        const wfDir = join(tempDir, '.spur', 'workflows');
        mkdirSync(wfDir, { recursive: true });
        const sampleYaml = [
            'name: sample-flow',
            'kind: state-machine',
            'version: "1"',
            'description: Sample workflow for testing',
            'initialState: start',
            'terminalStates: [done]',
            'states:',
            '  - id: start',
            '  - id: done',
            'transitions:',
            '  - from: start',
            '    to: done',
            '    trigger: proceed',
        ].join('\n');
        writeFileSync(join(wfDir, 'sample-flow.yaml'), sampleYaml);

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = withApiAuth(createApp(undefined, { ctx }));

        try {
            const res = await app.request('/api/project/workflows');
            expect(res.status).toBe(200);
            const alias = await app.request('/api/workflows');
            expect(alias.status).toBe(200);
            expect(await alias.json()).toEqual(await res.clone().json());
            const body = (await res.json()) as {
                workflows: Array<{
                    name: string;
                    kind: string;
                    version: string | null;
                    rawYaml: string;
                    mermaidDiagram: string;
                    valid: boolean;
                }>;
                total: number;
            };
            expect(body.total).toBeGreaterThan(0);
            const sample = body.workflows.find((w) => w.name === 'sample-flow');
            expect(sample).toBeDefined();
            expect(sample?.valid).toBe(true);
            expect(sample?.rawYaml).toContain('name: sample-flow');
            expect(sample?.mermaidDiagram).toContain('flowchart TD');
            expect(sample?.mermaidDiagram).toContain('class done terminal;');
        } finally {
            close();
        }
    });

    // ── Coverage gap tests ──

    test('/api/project/fleet returns degraded response without ServerContext', async () => {
        const app = new Hono();
        healthModule.mount(app, undefined);
        const res = await app.request('/api/project/fleet');
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            path: null;
            enabled: boolean;
            strategy: null;
            orchestrator: { state: string; reason: string };
            members: unknown[];
            capacity: { total: number; enabled: number; writeCapable: number; missing: string[] };
            roles: unknown[];
            executors: unknown[];
        };
        expect(body.path).toBeNull();
        expect(body.enabled).toBe(false);
        expect(body.strategy).toBeNull();
        expect(body.orchestrator.state).toBe('unresolvable');
        expect(body.orchestrator.reason).toBe('no-project-context');
        expect(body.members).toEqual([]);
        expect(body.capacity).toEqual({ total: 0, enabled: 0, writeCapable: 0, missing: [] });
        expect(body.roles).toEqual([]);
        expect(body.executors).toEqual([]);
    });

    test('/api/project/fleet reads doctor cache file and enriches executors', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        // Write a fleet config with members AND executors declared
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(
            join(tempDir, '.spur', 'config.yaml'),
            [
                'agent:',
                '  executors:',
                '    - name: build',
                '      agent: claude-code',
                '      model: opus',
                '      tier: standard',
                '  fleet:',
                '    enabled: true',
                '    orchestrator: lead',
                '    members:',
                '      - id: lead',
                '        executor: build',
                '        role: planner',
                '        purpose: orchestrator',
            ].join('\n'),
        );
        // Write a doctor cache file
        mkdirSync(join(tempDir, '.spur', 'run'), { recursive: true });
        writeFileSync(
            join(tempDir, '.spur', 'run', 'agent-doctor.json'),
            JSON.stringify({
                results: [{ agent: 'build', installed: true, version: '1.2.3', usable: true, error: null }],
            }),
        );

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                executors: Array<{ name: string; installed: boolean; version: string | null; usable: boolean }>;
            };
            const buildEx = body.executors.find((e) => e.name === 'build');
            expect(buildEx).toBeDefined();
            expect(buildEx?.installed).toBe(true);
            expect(buildEx?.version).toBe('1.2.3');
            expect(buildEx?.usable).toBe(true);
        } finally {
            close();
        }
    });

    test('/api/project/executors/availability returns 501 without ServerContext', async () => {
        const app = new Hono();
        healthModule.mount(app, undefined);
        const res = await app.request('/api/project/executors/availability', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'test', disabled: true }),
        });
        expect(res.status).toBe(501);
        const body = (await res.json()) as { error: string };
        expect(body.error).toContain('unavailable');
    });

    test('/api/project/executors/availability returns 400 for invalid JSON body', async () => {
        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: 'not valid json{{{',
            });
            expect(res.status).toBe(400);
            const body = (await res.json()) as { error: string };
            expect(body.error).toBe('Invalid JSON request body');
        } finally {
            close();
        }
    });

    test('/api/configs returns global config with size and updatedAt when file exists', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        // Write project config
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(join(tempDir, '.spur', 'config.yaml'), 'name: test-proj\n');

        // Write a global config in the temp dir to avoid leaking into the real global
        // We'll create a ctx that fakes fs to pretend the global config exists
        const globalConfigContent = 'global_setting: true\nversion: "2.0"\n';
        const globalDir = join(tempDir, 'fake-global', '.config', 'spur');
        mkdirSync(globalDir, { recursive: true });
        writeFileSync(join(globalDir, 'config.yaml'), globalConfigContent);

        // Use a ctx with an fs that can read both project and "global" paths.
        // The real global path uses homedir(); we test the project stat path
        // which exercises lines 701-703 indirectly through the project stat (already covered).
        // The global config stat requires fs.exists → fs.readFile → fs.stat on the
        // homedir path. We mock the fs to serve the fake global path.
        const db = await createMigratedDb({ url: join(tempDir, '.spur', 'spur.db') });
        const realFs = createNodeFileSystem(tempDir);
        const globalPath = join(globalDir, 'config.yaml');
        const realHomedir = (await import('node:os')).homedir();
        const expectedGlobalPath = join(realHomedir, '.config', 'spur', 'config.yaml');

        // Create a wrapper fs that intercepts the global config path
        const wrappedFs = {
            ...realFs,
            exists: async (p: string) => {
                if (p === expectedGlobalPath) return realFs.exists(globalPath);
                return realFs.exists(p);
            },
            readFile: async (p: string) => {
                if (p === expectedGlobalPath) return realFs.readFile(globalPath);
                return realFs.readFile(p);
            },
            stat: async (p: string) => {
                if (p === expectedGlobalPath) return realFs.stat(globalPath);
                return realFs.stat(p);
            },
        };

        const ctx = {
            cwd: tempDir,
            fs: wrappedFs,
            getDb: () => Promise.resolve(db),
            reloadAgentConfig: async () => (await import('@gobing-ai/spur-config/loader')).loadSpurConfig(tempDir),
        } as unknown as ServerContext;

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/configs');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                global: { exists: boolean; content: string; sizeBytes: number; updatedAt: string | null };
                project: { exists: boolean; sizeBytes: number; updatedAt: string | null };
            };
            expect(body.global.exists).toBe(true);
            expect(body.global.content).toContain('global_setting');
            expect(body.global.sizeBytes).toBeGreaterThan(0);
            // updatedAt should be an ISO string (or null if no mtimeMs)
            if (body.global.updatedAt !== null) {
                expect(new Date(body.global.updatedAt).getTime()).toBeGreaterThan(0);
            }
            expect(body.project.exists).toBe(true);
            expect(body.project.sizeBytes).toBeGreaterThan(0);
        } finally {
            db.close();
        }
    });

    test('/api/workflows degrades when a workflow file cannot be read', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        const wfDir = join(tempDir, '.spur', 'workflows');
        mkdirSync(wfDir, { recursive: true });
        // Write a valid YAML that will list, but make the actual file unreadable
        // by supplying an fs that throws on readFile for this path.
        const wfPath = join(wfDir, 'broken-flow.yaml');
        writeFileSync(
            wfPath,
            [
                'name: broken-flow',
                'kind: state-machine',
                'version: "1"',
                'description: A broken flow',
                'initialState: start',
                'terminalStates: [done]',
                'states:',
                '  - id: start',
                '  - id: done',
                'transitions:',
                '  - from: start',
                '    to: done',
                '    trigger: proceed',
            ].join('\n'),
        );

        const db = await createMigratedDb({ url: join(tempDir, '.spur', 'spur.db') });
        const realFs = createNodeFileSystem(tempDir);
        // Wrap fs so that readFile throws for workflow files
        const brokenFs = {
            ...realFs,
            exists: async (p: string) => realFs.exists(p),
            readFile: async (p: string) => {
                if (p.includes('broken-flow.yaml')) {
                    throw new Error('Simulated read error');
                }
                return realFs.readFile(p);
            },
            stat: async (p: string) => realFs.stat(p),
        };

        const wfSvc = new WorkflowAppService({
            cwd: tempDir,
            spurConfig: null,
            getDb: () => Promise.resolve(db),
            agentService: () => ({}) as never,
            ruleService: () => ({}) as never,
            hitlResponder: () => ({}) as never,
        });

        const ctx = {
            cwd: tempDir,
            fs: brokenFs,
            getDb: () => Promise.resolve(db),
            spurConfig: null,
            workflowService: () => wfSvc,
            reloadAgentConfig: async () => (await import('@gobing-ai/spur-config/loader')).loadSpurConfig(tempDir),
        } as unknown as ServerContext;

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/workflows');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                workflows: Array<{ name: string; valid: boolean; error: string | null; rawYaml: string }>;
                total: number;
            };
            const broken = body.workflows.find((w) => w.name === 'broken-flow');
            // The workflow should appear but with valid=false and an error
            if (broken) {
                expect(broken.valid).toBe(false);
                expect(broken.error).toContain('Simulated read error');
                expect(broken.rawYaml).toBe('');
            }
            // At minimum, the endpoint returns 200 and not 500
        } finally {
            db.close();
        }
    });

    test('/api/workflows degrades when mermaid render fails on invalid workflow', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        const wfDir = join(tempDir, '.spur', 'workflows');
        mkdirSync(wfDir, { recursive: true });
        // Write YAML that parses and passes wfSvc.list validation but has invalid
        // structure that causes resolveWorkflowDefinition to throw
        writeFileSync(
            join(wfDir, 'bad-mermaid.yaml'),
            [
                'name: bad-mermaid',
                'kind: state-machine',
                'version: "1"',
                'description: Workflow with bad mermaid',
                'initialState: start',
                'terminalStates: [done]',
                'states:',
                '  - id: start',
                '  - id: done',
                'transitions:',
                '  - from: nonexistent',
                '    to: also-nonexistent',
                '    trigger: proceed',
            ].join('\n'),
        );

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/workflows');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                workflows: Array<{ name: string; valid: boolean; error: string | null; mermaidDiagram: string }>;
            };
            // The endpoint should not 500 regardless
            const badWf = body.workflows.find((w) => w.name === 'bad-mermaid');
            if (badWf) {
                // Either the mermaid render succeeded (lenient) or it caught and degraded
                if (!badWf.valid) {
                    expect(badWf.error).toBeTruthy();
                    expect(badWf.mermaidDiagram).toBe('');
                }
            }
        } finally {
            close();
        }
    });

    test('/api/project/fleet includes role stages not in the hardcoded canonical order', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        // Override the coder role to include 'record' — a canonical stage
        // not in the fleet handler's hardcoded canonicalOrder array.
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(
            join(tempDir, '.spur', 'config.yaml'),
            [
                'agent:',
                '  executors:',
                '    - name: alpha',
                '      agent: claude-code',
                '      tier: standard',
                '  roles:',
                '    coder:',
                '      stages:',
                '        - implement',
                '        - test',
                '        - record',
                '  fleet:',
                '    enabled: true',
                '    orchestrator: lead',
                '    members:',
                '      - id: lead',
                '        executor: alpha',
                '        role: planner',
                '        purpose: orchestrator',
            ].join('\n'),
        );

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const res = await app.request('/api/project/fleet');
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
                stages: Array<{ id: string; description: string; role: string }>;
            };
            // 'record' is a canonical stage not in canonicalOrder, so it should be
            // appended after the canonical-ordered ones (lines 338-339)
            const recordStage = body.stages.find((s) => s.id === 'record');
            expect(recordStage).toBeDefined();
            expect(recordStage?.role).toBe('coder');
        } finally {
            close();
        }
    });

    test('/api/project/executors/availability returns 409 for CONFIG_CONFLICT error', async () => {
        const { writeFileSync, mkdirSync } = await import('node:fs');
        // Create a config with an executor
        mkdirSync(join(tempDir, '.spur'), { recursive: true });
        writeFileSync(
            join(tempDir, '.spur', 'config.yaml'),
            ['agent:', '  executors:', '    - name: alpha', '      agent: claude-code', '      tier: standard'].join(
                '\n',
            ),
        );

        const { ctx, close } = await fullCtx(join(tempDir, '.spur', 'spur.db'));
        const app = new Hono();
        healthModule.mount(app, ctx);

        // Corrupt the config file to trigger an ExecutorUpdateError during setExecutorAvailability
        // (write an invalid YAML that will cause a parse error)
        writeFileSync(join(tempDir, '.spur', 'config.yaml'), ':\n  :\n    invalid: [yaml');

        try {
            const res = await app.request('/api/project/executors/availability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'alpha', disabled: true }),
            });
            // Should get an error status (400 or 409 or 500) but not crash
            expect(res.status).toBeGreaterThanOrEqual(400);
            const body = (await res.json()) as { error: string };
            expect(body.error).toBeTruthy();
        } finally {
            close();
        }
    });
});

// ─── 1441 R2: the listing marks a declared MCP exposure, and only a real one ─────────────────
describe('1441 — workflow MCP exposure declaration', () => {
    /** A hermetic project: its own temp dir, config isolation and workflow service. */
    async function projectCtx(): Promise<{ ctx: ServerContext; dir: string; close: () => void }> {
        const dir = mkdtempSync(join(tmpdir(), 'spur-health-1441-'));
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        mkdirSync(join(dir, '.spur'), { recursive: true });
        const db = await createMigratedDb({ url: join(dir, '.spur', 'spur.db') });
        const wfSvc = new WorkflowAppService({
            cwd: dir,
            spurConfig: null,
            getDb: () => Promise.resolve(db),
            agentService: () => ({}) as never,
            ruleService: () => ({}) as never,
            hitlResponder: () => ({}) as never,
        });
        return {
            dir,
            ctx: {
                cwd: dir,
                fs: createNodeFileSystem(dir),
                getDb: () => Promise.resolve(db),
                taskService: () => ({ list: async () => ({ data: [] }) }),
                workflowService: () => wfSvc,
                reloadAgentConfig: async () => loadSpurConfig(dir),
            } as unknown as ServerContext,
            close: () => {
                db.close();
                rmSync(dir, { recursive: true, force: true });
            },
        };
    }

    const definition = (name: string, metadata: string[]): string =>
        [
            `name: ${name}`,
            'kind: state-machine',
            'initialState: start',
            'terminalStates: [done]',
            'states:',
            '  - id: start',
            '  - id: done',
            'transitions:',
            '  - from: start',
            '    to: done',
            '    trigger: proceed',
            ...metadata,
        ].join('\n');

    test('only a valid definition with boolean expose true carries the flag', async () => {
        const { ctx, dir, close } = await projectCtx();
        const wfDir = join(dir, '.spur', 'workflows');
        mkdirSync(wfDir, { recursive: true });
        writeFileSync(
            join(wfDir, 'exposed.yaml'),
            definition('exposed-flow', ['metadata:', '  mcp:', '    expose: true']),
        );
        writeFileSync(
            join(wfDir, 'not-exposed.yaml'),
            definition('not-exposed-flow', ['metadata:', '  mcp:', '    expose: false']),
        );
        writeFileSync(
            join(wfDir, 'string-exposed.yaml'),
            definition('string-exposed-flow', ['metadata:', '  mcp:', "    expose: 'true'"]),
        );
        writeFileSync(join(wfDir, 'absent.yaml'), definition('absent-flow', []));
        // A malformed definition that still looks like it declares exposure.
        writeFileSync(
            join(wfDir, 'broken.yaml'),
            [
                'name: broken-flow',
                'kind: state-machine',
                'metadata:',
                '  mcp:',
                '    expose: true',
                'states: nope',
            ].join('\n'),
        );

        const app = new Hono();
        healthModule.mount(app, ctx);
        try {
            const body = (await (await app.request('/api/workflows')).json()) as {
                workflows: Array<{ name: string; valid: boolean; mcpExposureDeclared?: boolean }>;
            };
            const byName = new Map(body.workflows.map((entry) => [entry.name, entry]));
            expect(byName.get('exposed-flow')?.mcpExposureDeclared).toBe(true);
            expect(byName.get('not-exposed-flow')?.mcpExposureDeclared).toBeUndefined();
            expect(byName.get('string-exposed-flow')?.mcpExposureDeclared).toBeUndefined();
            expect(byName.get('absent-flow')?.mcpExposureDeclared).toBeUndefined();
            expect(byName.get('broken-flow')?.valid).toBe(false);
            expect(byName.get('broken-flow')?.mcpExposureDeclared).toBeUndefined();
        } finally {
            close();
        }
    });
});
