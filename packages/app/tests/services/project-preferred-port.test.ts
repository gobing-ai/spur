import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { ProjectRegistry, setPortProbeForTests } from '../../src/services/project-registry';
import { setDetachedServeSpawnForTests, startRegisteredProject } from '../../src/services/project-start';

// K47 / 1570: `preferredPort` is operator intent stored beside the runtime `port`, so a stop
// (which zeroes the runtime port) never erases it. A pin binds strictly — it never falls back to
// the allocation band — and the band never hands out another entry's pin.

describe('projects.json preferredPort (K47 R6/R7/R8)', () => {
    let tempDir: string;
    let projectsFile: string;
    let registry: ProjectRegistry;
    let projectPath: string;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-preferred-port-'));
        projectsFile = join(tempDir, 'projects.json');
        projectPath = mkdtempSync(join(tmpdir(), 'spur-preferred-proj-'));
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        registry = new ProjectRegistry(projectsFile);
    });

    afterEach(() => {
        setPortProbeForTests(undefined);
        setDetachedServeSpawnForTests(undefined);
        removeEnvVar('SPUR_PROJECTS_FILE');
        for (const dir of [tempDir, projectPath]) {
            if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        }
    });

    function rawFile(): { schema_version: number; projects: Array<Record<string, unknown>> } {
        return JSON.parse(readFileSync(projectsFile, 'utf8')) as {
            schema_version: number;
            projects: Array<Record<string, unknown>>;
        };
    }

    it('round-trips preferredPort under schema_version 1 across registry rewrites (R6)', async () => {
        await registry.upsert({ name: 'Pinned', path: projectPath, port: 0, preferredPort: 3101 });
        // A runtime-port write is the path a stop or a serve shutdown takes; it must not drop the pin.
        expect(await registry.setPort(projectPath, 4100)).toBe(true);
        await registry.setPort(projectPath, 0);

        const file = rawFile();
        expect(file.schema_version).toBe(1);
        expect(file.projects[0]?.preferredPort).toBe(3101);
        expect(file.projects[0]?.port).toBe(0);

        // A re-`add` that omits --port preserves the stored pin.
        const entry = await registry.upsert({ name: 'Pinned', path: projectPath });
        expect(entry.preferredPort).toBe(3101);
    });

    it('loads an entry without preferredPort unchanged (R6)', async () => {
        await registry.upsert({ name: 'Plain', path: projectPath, port: 0 });
        const [entry] = await registry.list();
        expect(entry?.preferredPort).toBeUndefined();
        expect(rawFile().projects[0]).not.toHaveProperty('preferredPort');
    });

    it('refuses a pin outside 1024–65535, on a remote host, or already pinned by a local entry (R9)', async () => {
        await expect(registry.upsert({ name: 'Low', path: projectPath, preferredPort: 80 })).rejects.toThrow(/1024/);
        await expect(registry.upsert({ name: 'High', path: projectPath, preferredPort: 70000 })).rejects.toThrow(
            /65535/,
        );
        await expect(
            registry.upsert({ name: 'Remote', path: '/srv/remote', host: 'remote.example', preferredPort: 3101 }),
        ).rejects.toThrow(/local/i);
        expect(existsSync(projectsFile)).toBe(false);

        await registry.upsert({ name: 'Pinned', path: projectPath, preferredPort: 3101 });
        const otherPath = mkdtempSync(join(tmpdir(), 'spur-preferred-other-'));
        try {
            await expect(registry.upsert({ name: 'Other', path: otherPath, preferredPort: 3101 })).rejects.toThrow(
                /3101/,
            );
            const projects = rawFile().projects;
            expect(projects).toHaveLength(1);
        } finally {
            rmSync(otherPath, { recursive: true, force: true });
        }
    });

    it('binds the pinned port strictly and fails naming it when it is held (R7)', async () => {
        await registry.upsert({ name: 'Pinned', path: projectPath, port: 0, preferredPort: 3101 });
        setPortProbeForTests(async (port) => (port === 3101 ? 'in-use' : 'available'));
        setDetachedServeSpawnForTests(() => ({ exitCode: null, unref: () => {} }));

        await expect(startRegisteredProject(registry, 'Pinned')).rejects.toThrow(/3101/);
        // A refused pin never records a runtime port: the next start retries the same pin.
        expect((await registry.getByName('Pinned'))?.port).toBe(0);
    });

    it('binds the pinned port when it is free (R7)', async () => {
        await registry.upsert({ name: 'Pinned', path: projectPath, port: 0, preferredPort: 3101 });
        const live = new Set<number>();
        setPortProbeForTests(async (port) => (live.has(port) ? 'in-use' : 'available'));
        const spawned: string[][] = [];
        setDetachedServeSpawnForTests((cmd) => {
            spawned.push(cmd);
            live.add(3101);
            return { exitCode: null, unref: () => {} };
        });

        const result = await startRegisteredProject(registry, 'Pinned');
        expect(result.port).toBe(3101);
        expect(spawned[0]).toContain('3101');
        expect((await registry.getByName('Pinned'))?.port).toBe(3101);
    });

    it('never binds a reserved (gateway) port even when it is pinned (R7)', async () => {
        await registry.upsert({ name: 'GatewayClash', path: projectPath, port: 0, preferredPort: 3101 });
        setPortProbeForTests(async () => 'available');
        setDetachedServeSpawnForTests(() => ({ exitCode: null, unref: () => {} }));

        await expect(
            startRegisteredProject(registry, 'GatewayClash', { reservedPorts: new Set([3101]) }),
        ).rejects.toThrow(/3101/);
        expect((await registry.getByName('GatewayClash'))?.port).toBe(0);
    });

    it('never allocates a port another entry pins (R8)', async () => {
        await registry.upsert({ name: 'Pinned', path: projectPath, port: 0, preferredPort: 3000 });
        const free = mkdtempSync(join(tmpdir(), 'spur-preferred-free-'));
        try {
            await registry.upsert({ name: 'Unpinned', path: free, port: 0 });
            // Every band probe reports free: only the pin can keep 3000 out of the result.
            setPortProbeForTests(async () => 'available');
            const allocated = await registry.allocatePort();
            expect(allocated).not.toBe(3000);
        } finally {
            rmSync(free, { recursive: true, force: true });
        }
    });

    it('refuses an explicit port held by a foreign listener instead of reporting success (R7)', async () => {
        await registry.upsert({ name: 'Explicit', path: projectPath, port: 0 });
        setPortProbeForTests(async (port) => (port === 3300 ? 'in-use' : 'available'));
        setDetachedServeSpawnForTests(() => ({ exitCode: null, unref: () => {} }));

        await expect(startRegisteredProject(registry, 'Explicit', { port: 3300 })).rejects.toThrow(/3300/);
        expect((await registry.getByName('Explicit'))?.port).toBe(0);
    });
});
