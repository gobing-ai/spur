import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as fs from 'node:fs';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    unlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import {
    classifyPortBindError,
    findListeningPid,
    isPortAvailable,
    isPortLive,
    normalizeProjectPath,
    ProjectRegistry,
    portBindingAvailable,
    probePort,
    setPortProbeForTests,
    setProcessHelpersForTests,
} from '../../src/services/project-registry';

describe('ProjectRegistry', () => {
    let tempDir: string;
    let projectsFile: string;
    let registry: ProjectRegistry;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-project-registry-test-'));
        projectsFile = join(tempDir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        registry = new ProjectRegistry(projectsFile);
    });

    afterEach(() => {
        setPortProbeForTests(undefined);
        setProcessHelpersForTests(undefined);
        removeEnvVar('SPUR_PROJECTS_FILE');
        if (existsSync(tempDir)) {
            rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it('should initialize empty list when file does not exist', async () => {
        const list = await registry.list();
        expect(list).toEqual([]);
    });

    it('should upsert and retrieve a project by path and name', async () => {
        const entry = await registry.upsert({
            name: 'Test Project',
            path: tempDir,
            port: 0,
        });

        expect(entry.name).toBe('Test Project');
        expect(entry.path).toBe(normalizeProjectPath(tempDir));
        expect(entry.port).toBe(0);

        const fetchedByPath = await registry.getByPath(tempDir);
        expect(fetchedByPath?.name).toBe('Test Project');

        const fetchedByName = await registry.getByName('Test Project');
        expect(fetchedByName?.path).toBe(normalizeProjectPath(tempDir));

        // Case-insensitive name lookup
        const fetchedByLower = await registry.getByName('test project');
        expect(fetchedByLower?.name).toBe('Test Project');
    });

    // Bucket A test: OS bind is the unit under test.
    // CI dependency note: .github/workflows/ci.yml runs bun run check unsandboxed.
    // If CI ever loses TCP bind capability, these tests decay to green-by-absence.
    it('should update port for an existing project when port is live', async () => {
        if (!(await portBindingAvailable())) {
            console.warn(
                '[SKIP:port-bind-denied] TCP port binding is denied in this environment. This OS bind test executes in CI unsandboxed.',
            );
            return;
        }
        await registry.upsert({ name: 'Spur', path: tempDir, port: 0 });

        // Start a dummy server on free port
        const server = createServer();
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
        const address = server.address();
        const livePort = typeof address === 'object' && address ? address.port : 0;

        try {
            const updated = await registry.setPort(tempDir, livePort);
            expect(updated).toBe(true);

            const fetched = await registry.getByPath(tempDir);
            expect(fetched?.port).toBe(livePort);
        } finally {
            server.close();
        }
    });

    it('should return false when setPort is called for non-existent project', async () => {
        const res = await registry.setPort('/non/existent/path', 3000);
        expect(res).toBe(false);
    });

    // A local `spur self serve` shutdown deregisters with setPort(path, 0). When the
    // same path is also registered for a remote host, a path-only match zeroed
    // the REMOTE entry (the live 3003 serve) and reported it as stopped
    // (observed 2026-10-22 on knowledge-kit @192.168.87.27).
    it('should clear only the local entry when the same path exists for a remote host', async () => {
        await registry.upsert({ name: 'Shared', path: tempDir, port: 3003, host: '192.168.87.27' });
        await registry.upsert({ name: 'Shared', path: tempDir, port: 3005, host: 'localhost' });

        expect(await registry.setPort(tempDir, 0)).toBe(true);

        const entries = registry.readRaw().projects;
        expect(entries.find((p) => p.host === '192.168.87.27')?.port).toBe(3003);
        expect(entries.find((p) => p.host === 'localhost')?.port).toBe(0);
    });

    it('should target the named host when setPort receives one', async () => {
        await registry.upsert({ name: 'Shared', path: tempDir, port: 3003, host: '192.168.87.27' });
        await registry.upsert({ name: 'Shared', path: tempDir, port: 3005, host: 'localhost' });

        expect(await registry.setPort(tempDir, 0, '192.168.87.27')).toBe(true);

        const entries = registry.readRaw().projects;
        expect(entries.find((p) => p.host === '192.168.87.27')?.port).toBe(0);
        expect(entries.find((p) => p.host === 'localhost')?.port).toBe(3005);
    });

    it('should remove only the entry for the requested host', async () => {
        await registry.upsert({ name: 'Shared', path: tempDir, port: 3003, host: '192.168.87.27' });
        await registry.upsert({ name: 'Shared', path: tempDir, port: 0, host: 'localhost' });

        expect(await registry.remove('Shared', 'localhost')).toBe(true);

        const entries = registry.readRaw().projects;
        expect(entries).toHaveLength(1);
        expect(entries[0]?.host).toBe('192.168.87.27');
        expect(entries[0]?.port).toBe(3003);
    });

    it('should prefer the local entry over a preceding remote entry in getByName and getByPath', async () => {
        setPortProbeForTests(async (port) => (port === 3002 ? 'in-use' : 'available'));
        await registry.upsert({ name: 'KnowledgeKit', path: tempDir, port: 0, host: 'spur.example.net' });
        await registry.upsert({ name: 'KnowledgeKit', path: tempDir, port: 3002, host: 'localhost' });

        const byNameExact = await registry.getByName('KnowledgeKit');
        expect(byNameExact?.host).toBe('localhost');
        expect(byNameExact?.port).toBe(3002);

        const byNameLower = await registry.getByName('knowledgekit');
        expect(byNameLower?.host).toBe('localhost');
        expect(byNameLower?.port).toBe(3002);

        const byPath = await registry.getByPath(tempDir);
        expect(byPath?.host).toBe('localhost');
        expect(byPath?.port).toBe(3002);
    });

    it('should still return a remote entry from getByName and getByPath when no local entry matches', async () => {
        await registry.upsert({ name: 'RemoteOnly', path: '/var/remote/only', port: 3456, host: 'spur.example.net' });

        const byName = await registry.getByName('remoteonly');
        expect(byName?.host).toBe('spur.example.net');
        expect(byName?.port).toBe(3456);

        const byPath = await registry.getByPath('/var/remote/only');
        expect(byPath?.host).toBe('spur.example.net');
        expect(byPath?.port).toBe(3456);
    });

    it('should remove a project entry by name or path', async () => {
        await registry.upsert({ name: 'Project A', path: tempDir });
        const removed = await registry.remove('Project A');
        expect(removed).toBe(true);

        const list = await registry.list();
        expect(list.length).toBe(0);

        // Removal of non-existent project returns false
        const removeNonExistent = await registry.remove('NonExistent');
        expect(removeNonExistent).toBe(false);
    });

    // Bucket A test: allocatePort binds real ports on the OS.
    it('should allocate a port in 3000-3999 band and respect preferredPort', async () => {
        if (!(await portBindingAvailable())) {
            console.warn(
                '[SKIP:port-bind-denied] TCP port binding is denied in this environment. This OS bind test executes in CI unsandboxed.',
            );
            return;
        }
        const port = await registry.allocatePort();
        expect(port).toBeGreaterThanOrEqual(3000);
        expect(port).toBeLessThanOrEqual(3999);
        const available = await isPortAvailable(port);
        expect(available).toBe(true);

        // Preferred port allocation
        const preferred = await registry.allocatePort(3888);
        expect(preferred).toBe(3888);
    });

    it('should throw when all ports in range 3000-3999 are claimed', async () => {
        const fullList = Array.from({ length: 1000 }, (_, i) => ({
            name: `Project ${i}`,
            path: `/path/${i}`,
            port: 3000 + i,
        }));
        registry.writeRaw({ schema_version: 1, projects: fullList });

        expect(registry.allocatePort()).rejects.toThrow('No available ports in range 3000–3999');
    });

    it('should handle lock contention and retry in withLock', async () => {
        const lockDir = `${projectsFile}.lock`;
        mkdirSync(lockDir, { recursive: true });

        const lockPromise = registry.upsert({ name: 'Lock Project', path: tempDir });

        setTimeout(() => {
            if (existsSync(lockDir)) {
                rmSync(lockDir, { recursive: true, force: true });
            }
        }, 80);

        const entry = await lockPromise;
        expect(entry.name).toBe('Lock Project');
    });

    it('should heal stale port entries when process is not listening', async () => {
        await registry.upsert({ name: 'Stale Project', path: tempDir, port: 3999 });

        // list() triggers healStale()
        const projects = await registry.list();
        const staleEntry = projects.find((p) => p.name === 'Stale Project');
        expect(staleEntry?.port).toBe(0);
    });

    it('should purge non-existent project directories during list', async () => {
        const missingDir = join(tempDir, 'does-not-exist');
        await registry.upsert({ name: 'Valid Project', path: tempDir, port: 0 });
        await registry.upsert({ name: 'Missing Project', path: missingDir, port: 0 });

        const projects = await registry.list();
        expect(projects.map((p) => p.name)).toEqual(['Valid Project']);
    });

    it('should handle corrupt file in readRaw gracefully', () => {
        writeFileSync(projectsFile, '{ invalid json', 'utf-8');
        const raw = registry.readRaw();
        expect(raw).toEqual({ schema_version: 1, projects: [] });
    });

    it('should correctly report isPortLive for non-listening and invalid ports', async () => {
        expect(await isPortLive(0)).toBe(false);
        expect(await isPortLive(-1)).toBe(false);
        expect(await isPortLive(59999)).toBe(false);
    });

    // Bucket A test: checks IPv6 dual-stack OS bind.
    it('should detect IPv6 localhost listeners (Bun.serve hostname localhost)', async () => {
        if (!(await portBindingAvailable())) {
            console.warn(
                '[SKIP:port-bind-denied] TCP port binding is denied in this environment. This OS bind test executes in CI unsandboxed.',
            );
            return;
        }
        const server = createServer();
        await new Promise<void>((resolve) => server.listen(0, '::1', () => resolve()));
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        try {
            expect(port).toBeGreaterThan(0);
            expect(await isPortLive(port)).toBe(true);
        } finally {
            server.close();
        }
    });

    it('should heal tilde paths to absolute on list', async () => {
        const testSubdir = `tmp-spur-registry-heal-test-${Date.now()}`;
        const tildePath = `~/${testSubdir}`;
        const expandedPath = normalizeProjectPath(tildePath);
        try {
            mkdirSync(expandedPath, { recursive: true });
        } catch (err) {
            const code =
                err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
            if (code === 'EPERM' || code === 'EACCES') {
                console.warn(
                    '[SKIP:home-write-denied] Cannot create dir under $HOME in this environment. This tilde-heal test executes in CI unsandboxed.',
                );
                return;
            }
            throw err;
        }
        try {
            // Write a hand-edited registry entry with a tilde path (as users often do).
            writeFileSync(
                projectsFile,
                JSON.stringify(
                    {
                        schema_version: 1,
                        projects: [{ name: 'TildeProj', path: tildePath, port: 0 }],
                    },
                    null,
                    2,
                ),
                'utf-8',
            );
            const projects = await registry.list();
            expect(projects).toHaveLength(1);
            expect(projects[0]?.path.startsWith('~')).toBe(false);
            expect(projects[0]?.path).toBe(expandedPath);
        } finally {
            rmSync(expandedPath, { recursive: true, force: true });
        }
    });

    // Bucket A test: checks occupied and invalid ports on the OS.
    it('should correctly report isPortAvailable for occupied and invalid ports', async () => {
        expect(await isPortAvailable(0)).toBe(false);
        expect(await isPortAvailable(70000)).toBe(false);

        if (!(await portBindingAvailable())) {
            console.warn(
                '[SKIP:port-bind-denied] TCP port binding is denied in this environment. This OS bind test executes in CI unsandboxed.',
            );
            return;
        }

        // Occupied port check
        const server = createServer();
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
        const address = server.address();
        const busyPort = typeof address === 'object' && address ? address.port : 0;

        try {
            expect(await isPortAvailable(busyPort)).toBe(false);
        } finally {
            server.close();
        }
    });

    // AC1: classifyPortBindError unit tests covering error codes
    it('classifyPortBindError classifies error codes into in-use and denied', () => {
        expect(classifyPortBindError({ code: 'EADDRINUSE' })).toBe('in-use');
        expect(classifyPortBindError({ code: 'EADDRNOTAVAIL' })).toBe('in-use');
        expect(classifyPortBindError({ code: 'EPERM' })).toBe('denied');
        expect(classifyPortBindError({ code: 'EACCES' })).toBe('denied');
        expect(classifyPortBindError({ code: 'ECONNREFUSED' })).toBe('denied');
        expect(classifyPortBindError(new Error('generic'))).toBe('denied');
        expect(classifyPortBindError(null)).toBe('denied');
    });

    // AC1 / AC2: probePort & isPortAvailable via seam
    it('probePort and isPortAvailable wrap results and respect seam', async () => {
        setPortProbeForTests(async (port) => {
            if (port === 3001) return 'available';
            if (port === 3002) return 'in-use';
            return 'denied';
        });

        expect(await probePort(3001)).toBe('available');
        expect(await isPortAvailable(3001)).toBe(true);

        expect(await probePort(3002)).toBe('in-use');
        expect(await isPortAvailable(3002)).toBe(false);

        expect(await probePort(3003)).toBe('denied');
        expect(await isPortAvailable(3003)).toBe(false);
    });

    // AC3: allocatePort throws naming permission when all probes denied
    it('allocatePort throws naming permission when all probes are denied', async () => {
        setPortProbeForTests(async () => 'denied');

        await expect(registry.allocatePort()).rejects.toThrow(/permission/i);
        await expect(registry.allocatePort()).rejects.not.toThrow('No available ports in range 3000–3999');
    });

    // Regression (0585 R2 verify): the claimed-port skip also set `sawInUse`, so a single
    // registered project inside the band masked a fully denied environment and restored the
    // misleading exhaustion message — the common case for anyone actually using `spur projects`.
    it('allocatePort still names permission when a claimed port sits in the band', async () => {
        await registry.upsert({ name: 'Claimed', path: tempDir, port: 3005 });
        setPortProbeForTests(async () => 'denied');

        await expect(registry.allocatePort()).rejects.toThrow(/permission/i);
    });

    // A claimed port is not a denial signal either: with every port claimed no probe runs,
    // so the cause really is exhaustion and the original message must stand.
    it('allocatePort reports exhaustion when every port is claimed and none is probed', async () => {
        // Seeded directly: `upsert` keys on path, so 1000 calls with one path collapse
        // to a single entry and would not claim the band.
        writeFileSync(
            projectsFile,
            JSON.stringify({
                schema_version: 1,
                projects: Array.from({ length: 1000 }, (_, i) => ({
                    name: `P${3000 + i}`,
                    path: join(tempDir, `p${3000 + i}`),
                    port: 3000 + i,
                })),
            }),
        );
        const many = new ProjectRegistry(projectsFile);
        setPortProbeForTests(async () => 'denied');

        await expect(many.allocatePort()).rejects.toThrow('No available ports in range 3000–3999');
    });

    // AC4: allocatePort preserves exact exhaustion message when at least one port was in-use
    it('allocatePort preserves exhaustion message when at least one port is in-use', async () => {
        setPortProbeForTests(async (port) => (port === 3050 ? 'in-use' : 'denied'));

        await expect(registry.allocatePort()).rejects.toThrow('No available ports in range 3000–3999');
    });

    // Regression (0583 verify, 2026-08-18): withLock retried mkdir 50×50 ms before
    // giving up. A permission failure is permanent, so that backoff burned 2.5 s and
    // then failed anyway — it was the entire cost of three `startServer` tests blowing
    // the 5 s default in a home-write-denied environment. Retry contention, not denial.
    it('withLock fails fast and names permission when the lock cannot be created', async () => {
        const roParent = mkdtempSync(join(tmpdir(), 'spur-ro-registry-'));
        chmodSync(roParent, 0o555);
        try {
            // Parent EXISTS and is read-only, so the ensureDir guard is skipped and the
            // retry loop itself is what must fail fast.
            const denied = new ProjectRegistry(join(roParent, 'projects.json'));
            const started = Date.now();
            await expect(denied.withLock(async () => 'unreachable')).rejects.toThrow(/permission denied/i);
            // The 50×50 ms backoff would put this well past 2 s.
            expect(Date.now() - started).toBeLessThan(1000);
        } finally {
            chmodSync(roParent, 0o755);
            rmSync(roParent, { recursive: true, force: true });
        }
    });

    // Regression (2026-10-17): a server killed mid-`withLock` left `projects.json.lock/<pid>-<uuid>`
    // behind; with no owner recovery every later registry call failed after 2.5 s, so the Board
    // project switcher could no longer list projects.
    it('withLock reclaims a lock whose only marker belongs to a dead process', async () => {
        const child = Bun.spawn(['true']);
        await child.exited;
        const lockDir = `${projectsFile}.lock`;
        mkdirSync(lockDir);
        writeFileSync(join(lockDir, `${child.pid}-stale-marker`), '');

        const started = Date.now();
        expect(await registry.withLock(async () => 'ok')).toBe('ok');
        expect(Date.now() - started).toBeLessThan(1000);
        expect(existsSync(lockDir)).toBe(false);
    });

    it('withLock reclaims an abandoned empty lock directory older than the grace window', async () => {
        const lockDir = `${projectsFile}.lock`;
        mkdirSync(lockDir);
        const staleTime = new Date(Date.now() - 2000);
        utimesSync(lockDir, staleTime, staleTime);

        const started = Date.now();
        expect(await registry.withLock(async () => 'reclaimed')).toBe('reclaimed');
        expect(Date.now() - started).toBeLessThan(1000);
        expect(existsSync(lockDir)).toBe(false);
    });

    // AC1: A long-lived holder is never displaced
    it('AC1: long-lived holder is never displaced and third acquisition succeeds after release', async () => {
        const lockDir = `${projectsFile}.lock`;
        const reg1 = new ProjectRegistry(projectsFile);
        const reg2 = new ProjectRegistry(projectsFile);
        const reg3 = new ProjectRegistry(projectsFile);

        let resolveFirst: (() => void) | undefined;
        const firstBlocker = new Promise<void>((resolve) => {
            resolveFirst = resolve;
        });

        let firstEntered = false;
        let secondEntered = false;
        let thirdEntered = false;
        let firstMarker: string | undefined;

        const firstPromise = reg1.withLock(async () => {
            firstEntered = true;
            const markers = readdirSync(lockDir);
            expect(markers.length).toBe(1);
            firstMarker = markers[0];
            await firstBlocker;
            return 'first-done';
        });

        try {
            while (!firstEntered) {
                await new Promise((r) => setTimeout(r, 10));
            }

            // Second acquirer exhausts its 2.5s budget while first is held
            await expect(
                reg2.withLock(async () => {
                    secondEntered = true;
                    return 'second-done';
                }),
            ).rejects.toThrow(`Failed to acquire lock for project registry: ${lockDir}`);

            expect(secondEntered).toBe(false);
            expect(existsSync(lockDir)).toBe(true);
            expect(firstMarker).toBeDefined();
            expect(existsSync(join(lockDir, firstMarker ?? ''))).toBe(true);
        } finally {
            resolveFirst?.();
            await firstPromise;
        }

        // Third acquisition succeeds only after the first owner releases
        const thirdResult = await reg3.withLock(async () => {
            thirdEntered = true;
            return 'third-done';
        });
        expect(thirdEntered).toBe(true);
        expect(thirdResult).toBe('third-done');
        expect(existsSync(lockDir)).toBe(false);
    }, 15_000);

    // AC2: Short contention preserves both updates
    it('AC2: short contention preserves both updates and callbacks run serially', async () => {
        const reg1 = new ProjectRegistry(projectsFile);
        const reg2 = new ProjectRegistry(projectsFile);

        const alphaDir = join(tempDir, 'alpha');
        const betaDir = join(tempDir, 'beta');
        mkdirSync(alphaDir, { recursive: true });
        mkdirSync(betaDir, { recursive: true });

        const executionOrder: string[] = [];
        let releaseHolder: (() => void) | undefined;
        const holderBlocker = new Promise<void>((resolve) => {
            releaseHolder = resolve;
        });

        const holderPromise = reg1.withLock(async () => {
            executionOrder.push('holder-start');
            await holderBlocker;
            const data = reg1.readRaw();
            data.projects.push({ name: 'Project Alpha', path: normalizeProjectPath(alphaDir), port: 0 });
            reg1.writeRaw(data);
            executionOrder.push('holder-end');
        });

        while (executionOrder.length === 0) {
            await new Promise((r) => setTimeout(r, 10));
        }

        const secondPromise = reg2.upsert({ name: 'Project Beta', path: betaDir, port: 0 }).then(() => {
            executionOrder.push('second-finished');
        });

        // Let second enter its retry loop
        await new Promise((r) => setTimeout(r, 60));

        releaseHolder?.();
        await holderPromise;
        await secondPromise;

        expect(executionOrder).toEqual(['holder-start', 'holder-end', 'second-finished']);

        const list = await reg1.list();
        expect(list.length).toBe(2);
        expect(list.find((p) => p.name === 'Project Alpha')).toBeDefined();
        expect(list.find((p) => p.name === 'Project Beta')).toBeDefined();
    });

    // AC3: Old release cannot remove a replacement claim
    it('AC3: old release cannot remove a replacement claim when callback exits', async () => {
        const lockDir = `${projectsFile}.lock`;
        const reg1 = new ProjectRegistry(projectsFile);

        let releaseFirst: (() => void) | undefined;
        const firstBlocker = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        let firstEntered = false;

        const firstPromise = reg1.withLock(async () => {
            firstEntered = true;
            await firstBlocker;
            return 'first-done';
        });

        let replacementMarker: string | undefined;
        try {
            while (!firstEntered) {
                await new Promise((r) => setTimeout(r, 10));
            }

            // Replace the claim with another unique claim while first is held
            const markers = readdirSync(lockDir);
            expect(markers.length).toBe(1);
            const firstMarker = markers[0];
            if (firstMarker === undefined) throw new Error('missing marker');
            unlinkSync(join(lockDir, firstMarker));

            replacementMarker = `${process.pid + 999}-${crypto.randomUUID()}`;
            writeFileSync(join(lockDir, replacementMarker), '', { flag: 'wx' });

            // Allow first callback to exit
            releaseFirst?.();
            const res = await firstPromise;
            expect(res).toBe('first-done');

            // Old release must leave replacement marker and lock directory intact
            expect(existsSync(lockDir)).toBe(true);
            expect(existsSync(join(lockDir, replacementMarker))).toBe(true);
            expect(readdirSync(lockDir)).toEqual([replacementMarker]);
        } finally {
            releaseFirst?.();
            if (existsSync(lockDir)) {
                rmSync(lockDir, { recursive: true, force: true });
            }
        }
    });

    it('AC3 (throw): old release cannot remove a replacement claim when callback throws', async () => {
        const lockDir = `${projectsFile}.lock`;
        const reg1 = new ProjectRegistry(projectsFile);

        let rejectFirst: ((err: Error) => void) | undefined;
        const firstBlocker = new Promise<void>((_, reject) => {
            rejectFirst = reject;
        });
        let firstEntered = false;

        const firstPromise = reg1.withLock(async () => {
            firstEntered = true;
            await firstBlocker;
        });

        let replacementMarker: string | undefined;
        try {
            while (!firstEntered) {
                await new Promise((r) => setTimeout(r, 10));
            }

            // Replace the claim with another unique claim while first is held
            const markers = readdirSync(lockDir);
            expect(markers.length).toBe(1);
            const firstMarker = markers[0];
            if (firstMarker === undefined) throw new Error('missing marker');
            unlinkSync(join(lockDir, firstMarker));

            replacementMarker = `${process.pid + 999}-${crypto.randomUUID()}`;
            writeFileSync(join(lockDir, replacementMarker), '', { flag: 'wx' });

            // Make first callback throw
            rejectFirst?.(new Error('callback exploded'));
            await expect(firstPromise).rejects.toThrow('callback exploded');

            // Old release must leave replacement marker and lock directory intact
            expect(existsSync(lockDir)).toBe(true);
            expect(existsSync(join(lockDir, replacementMarker))).toBe(true);
            expect(readdirSync(lockDir)).toEqual([replacementMarker]);
        } finally {
            if (existsSync(lockDir)) {
                rmSync(lockDir, { recursive: true, force: true });
            }
        }
    });

    it('withLock cleans up lock directory and marker when callback throws', async () => {
        const lockDir = `${projectsFile}.lock`;
        await expect(
            registry.withLock(async () => {
                expect(existsSync(lockDir)).toBe(true);
                expect(readdirSync(lockDir).length).toBe(1);
                throw new Error('deliberate failure');
            }),
        ).rejects.toThrow('deliberate failure');

        expect(existsSync(lockDir)).toBe(false);

        // Immediate subsequent acquisition succeeds
        const next = await registry.withLock(async () => 'next-ok');
        expect(next).toBe('next-ok');
    });

    it('withLock marker initialization failure cleans up empty directory and rethrows', async () => {
        const lockDir = `${projectsFile}.lock`;
        let callbackExecuted = false;

        const origWrite = fs.writeFileSync;
        const spy = spyOn(fs, 'writeFileSync').mockImplementation((targetPath, ...rest) => {
            if (typeof targetPath === 'string' && targetPath.includes('.lock')) {
                throw new Error('simulated marker write failure');
            }
            return Reflect.apply(origWrite, fs, [targetPath, ...rest]);
        });

        try {
            await expect(
                registry.withLock(async () => {
                    callbackExecuted = true;
                    return 'should-not-run';
                }),
            ).rejects.toThrow('simulated marker write failure');

            expect(callbackExecuted).toBe(false);
            expect(existsSync(lockDir)).toBe(false);
        } finally {
            spy.mockRestore();
        }
    });

    it('withLock immediately propagates non-EEXIST filesystem errors without retries', async () => {
        const lockDir = `${projectsFile}.lock`;
        const origMkdir = fs.mkdirSync;
        const spy = spyOn(fs, 'mkdirSync').mockImplementation((targetPath, ...rest) => {
            if (typeof targetPath === 'string' && targetPath === lockDir) {
                const err = new Error('simulated ENOSPC error');
                (err as NodeJS.ErrnoException).code = 'ENOSPC';
                throw err;
            }
            return Reflect.apply(origMkdir, fs, [targetPath, ...rest]);
        });

        const started = Date.now();
        try {
            await expect(registry.withLock(async () => 'should-not-run')).rejects.toThrow('simulated ENOSPC error');
            expect(Date.now() - started).toBeLessThan(500);
        } finally {
            spy.mockRestore();
        }
    });

    // AC6: seam resets cleanly and production path is default
    it('setPortProbeForTests clears and restores default path', async () => {
        setPortProbeForTests(async () => 'in-use');
        expect(await probePort(3500)).toBe('in-use');
        setPortProbeForTests(undefined);
        // With seam cleared, probePort invalid port returns 'denied' directly without calling any mock
        expect(await probePort(0)).toBe('denied');
    });

    describe('refreshProjects', () => {
        it('purges non-existent project directories while preserving existing ones', async () => {
            const existingDir = mkdtempSync(join(tmpdir(), 'spur-existing-proj-'));
            const missingDir = join(tempDir, 'deleted-worktree-path');

            try {
                await registry.upsert({ name: 'Existing', path: existingDir, port: 3100 });
                await registry.upsert({ name: 'Deleted Worktree', path: missingDir, port: 0 });

                const initial = registry.readRaw().projects;
                expect(initial).toHaveLength(2);

                const result = await registry.refreshProjects();
                expect(result.removed).toHaveLength(1);
                expect(result.removed[0]?.name).toBe('Deleted Worktree');
                expect(result.terminated).toHaveLength(0);

                const remaining = registry.readRaw().projects;
                expect(remaining).toHaveLength(1);
                expect(remaining[0]?.name).toBe('Existing');
            } finally {
                if (existsSync(existingDir)) {
                    rmSync(existingDir, { recursive: true, force: true });
                }
            }
        });

        it('terminates lingering process on occupied port when purging deleted project', async () => {
            const missingDir = join(tempDir, 'deleted-with-serve');
            await registry.upsert({ name: 'Zombied Serve', path: missingDir, port: 3456 });

            let liveState = true;
            setPortProbeForTests(async (port) => {
                if (port === 3456) return liveState ? 'in-use' : 'available';
                return 'available';
            });

            const signalsReceived: Array<{ pid: number; signal: string }> = [];
            setProcessHelpersForTests({
                pidFinder: (port) => (port === 3456 ? 99999 : undefined),
                processKiller: (pid, signal) => {
                    signalsReceived.push({ pid, signal });
                    // Simulate process dying after SIGTERM
                    if (signal === 'SIGTERM') {
                        liveState = false;
                    }
                    return true;
                },
            });

            // 1156: termination now requires ownership proof — the listener must
            // answer service:spur and this exact project path over loopback HTTP.
            const ownedFetch = (async (input: string | URL) => {
                const url = new URL(String(input));
                const body =
                    url.pathname === '/api/health'
                        ? { status: 'ok', service: 'spur' }
                        : { name: 'Zombied Serve', path: normalizeProjectPath(missingDir) };
                return { ok: true, status: 200, json: async () => body } as unknown as Response;
            }) as unknown as typeof fetch;

            const result = await registry.refreshProjects({ killTimeoutMs: 200, fetchImpl: ownedFetch });
            expect(result.removed).toHaveLength(1);
            expect(result.removed[0]?.name).toBe('Zombied Serve');
            expect(result.terminated).toHaveLength(1);
            expect(result.terminated[0]).toEqual({ pid: 99999, port: 3456, signal: 'SIGTERM' });
            expect(signalsReceived).toEqual([{ pid: 99999, signal: 'SIGTERM' }]);

            const remaining = registry.readRaw().projects;
            expect(remaining).toHaveLength(0);
        });

        // 1167 regression: HTTP probes and kill waits must run outside the registry lock,
        // so the purge must already be persisted when the ownership probe fires.
        it('persists the purge before probing or stopping the stale listener', async () => {
            const missingDir = join(tempDir, 'deleted-purge-order');
            await registry.upsert({ name: 'Purge Order', path: missingDir, port: 3458 });

            setPortProbeForTests(async (port) => (port === 3458 ? 'in-use' : 'available'));
            setProcessHelpersForTests({
                pidFinder: (port) => (port === 3458 ? 99998 : undefined),
                processKiller: () => true,
            });

            let purgedAtProbeTime = false;
            const probeFetch = (async (input: string | URL) => {
                const url = new URL(String(input));
                if (url.pathname === '/api/health') {
                    purgedAtProbeTime = registry.readRaw().projects.every((p) => p.name !== 'Purge Order');
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ status: 'ok', service: 'spur' }),
                    } as unknown as Response;
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ name: 'Purge Order', path: normalizeProjectPath(missingDir) }),
                } as unknown as Response;
            }) as unknown as typeof fetch;

            await registry.refreshProjects({ killTimeoutMs: 200, fetchImpl: probeFetch });
            expect(purgedAtProbeTime).toBe(true);
        });

        // 1156 AC1 regression: before ownership verification, refresh SIGTERMed whatever
        // PID owned the stale port — including a foreign service (proven in review a71c).
        it('purges the deleted registration but never signals a foreign listener', async () => {
            const missingDir = join(tempDir, 'deleted-foreign-port');
            await registry.upsert({ name: 'Foreign Port', path: missingDir, port: 3457 });

            setPortProbeForTests(async (port) => (port === 3457 ? 'in-use' : 'available'));
            const signalsReceived: Array<{ pid: number; signal: string }> = [];
            setProcessHelpersForTests({
                pidFinder: (port) => (port === 3457 ? 99998 : undefined),
                processKiller: (pid, signal) => {
                    signalsReceived.push({ pid, signal });
                    return true;
                },
            });

            // A non-Spur service answers the port: identity proof fails closed.
            const foreignFetch = (async (input: string | URL) => {
                const url = new URL(String(input));
                const body =
                    url.pathname === '/api/health' ? { status: 'ok', service: 'nginx' } : { error: 'Not Found' };
                return { ok: true, status: 200, json: async () => body } as unknown as Response;
            }) as unknown as typeof fetch;

            const result = await registry.refreshProjects({ killTimeoutMs: 100, fetchImpl: foreignFetch });
            expect(result.removed).toHaveLength(1);
            expect(result.removed[0]?.name).toBe('Foreign Port');
            expect(result.terminated).toHaveLength(0);
            expect(result.terminatedProcesses).toHaveLength(0);
            expect(signalsReceived).toEqual([]);
            expect(registry.readRaw().projects).toHaveLength(0);
        });

        it('escalates to SIGKILL if port remains bound after killTimeoutMs', async () => {
            const missingDir = join(tempDir, 'stubborn-serve');
            await registry.upsert({ name: 'Stubborn Serve', path: missingDir, port: 3789 });

            // Port stays in-use after SIGTERM; the verified listener dies on SIGKILL.
            let liveState = true;
            setPortProbeForTests(async (port) => (port === 3789 && liveState ? 'in-use' : 'available'));

            const signalsReceived: Array<{ pid: number; signal: string }> = [];
            setProcessHelpersForTests({
                pidFinder: (port) => (port === 3789 ? 88888 : undefined),
                processKiller: (pid, signal) => {
                    signalsReceived.push({ pid, signal });
                    if (signal === 'SIGKILL') {
                        liveState = false;
                    }
                    return true;
                },
            });

            const ownedFetch = (async (input: string | URL) => {
                const url = new URL(String(input));
                const body =
                    url.pathname === '/api/health'
                        ? { status: 'ok', service: 'spur' }
                        : { name: 'Stubborn Serve', path: normalizeProjectPath(missingDir) };
                return { ok: true, status: 200, json: async () => body } as unknown as Response;
            }) as unknown as typeof fetch;

            const result = await registry.refreshProjects({ killTimeoutMs: 100, fetchImpl: ownedFetch });
            expect(result.removed).toHaveLength(1);
            expect(result.terminated).toHaveLength(1);
            expect(result.terminated[0]).toEqual({ pid: 88888, port: 3789, signal: 'SIGKILL' });
            expect(signalsReceived).toEqual([
                { pid: 88888, signal: 'SIGTERM' },
                { pid: 88888, signal: 'SIGKILL' },
            ]);
        });

        it('skips process termination when terminateProcesses is false', async () => {
            const missingDir = join(tempDir, 'skip-term');
            await registry.upsert({ name: 'Skip Term', path: missingDir, port: 3999 });

            setPortProbeForTests(async () => 'in-use');
            let killerCalled = false;
            setProcessHelpersForTests({
                pidFinder: () => 77777,
                processKiller: () => {
                    killerCalled = true;
                    return true;
                },
            });

            const result = await registry.refreshProjects({ terminateProcesses: false });
            expect(result.removed).toHaveLength(1);
            expect(result.terminated).toHaveLength(0);
            expect(killerCalled).toBe(false);
            expect(registry.readRaw().projects).toHaveLength(0);
        });

        it('findListeningPid safely ignores self and parent PID', async () => {
            setProcessHelpersForTests({
                pidFinder: () => process.pid,
            });
            expect(await findListeningPid(3000)).toBe(process.pid);

            // Clear test helper
            setProcessHelpersForTests(undefined);
            // Non-existent or invalid port returns undefined
            expect(await findListeningPid(-1)).toBeUndefined();
            expect(await findListeningPid(70000)).toBeUndefined();

            // Test with custom executor output filtering self & parent
            const mockExecutor = {
                run: async () => ({
                    exitCode: 0,
                    stdout: `${process.pid}\n${process.ppid}\n12345\n`,
                    stderr: '',
                }),
            };
            const foundPid = await findListeningPid(3000, mockExecutor as never, 'darwin');
            expect(foundPid).toBe(12345);
        });

        it('findListeningPid reads the owning PID from netstat on win32', async () => {
            const netstatStdout = [
                '  Proto  Local Address          Foreign Address        State           PID',
                '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       900',
                '  UDP    0.0.0.0:500            *:*                                    900',
                `  TCP    127.0.0.1:3001         0.0.0.0:0              LISTENING       ${process.pid}`,
                `  TCP    127.0.0.1:3001         0.0.0.0:0              LISTENING       ${process.ppid}`,
                '  TCP    127.0.0.1:3001         0.0.0.0:0              LISTENING       4242',
                '  TCP    127.0.0.1:3001         127.0.0.1:52000        ESTABLISHED     555',
                '  TCP    [::]:30010             [::]:0                 LISTENING       7777',
            ].join('\r\n');
            const netstatExecutor = {
                run: async () => ({ exitCode: 0, stdout: netstatStdout, stderr: '' }),
            };
            expect(await findListeningPid(3001, netstatExecutor as never, 'win32')).toBe(4242);

            const failingExecutor = {
                run: async () => ({ exitCode: 1, stdout: '', stderr: 'netstat not found' }),
            };
            expect(await findListeningPid(3001, failingExecutor as never, 'win32')).toBeUndefined();
        });

        it('resets closed port to 0 for local project during refreshProjects', async () => {
            const existingDir = mkdtempSync(join(tmpdir(), 'spur-local-proj-'));
            try {
                await registry.upsert({ name: 'Local Closed Port', path: existingDir, port: 3888, host: 'localhost' });
                setPortProbeForTests(async () => 'available'); // port 3888 is closed (not in-use)

                const result = await registry.refreshProjects();
                expect(result.removed).toHaveLength(0);
                expect(result.resetPorts).toHaveLength(1);
                expect(result.resetPorts[0]?.name).toBe('Local Closed Port');
                expect(result.resetPorts[0]?.port).toBe(3888);

                const updated = await registry.getByPath(existingDir);
                expect(updated?.port).toBe(0);
            } finally {
                if (existsSync(existingDir)) {
                    rmSync(existingDir, { recursive: true, force: true });
                }
            }
        });

        it('skips folder existence checking and keeps the port for an unreachable remote project', async () => {
            const remotePath = '/non/existent/remote/path';
            await registry.upsert({
                name: 'Remote Inaccessible',
                path: remotePath,
                port: 4567,
                host: 'remote.cloud.internal',
            });

            // Nothing answers on the remote host.
            setPortProbeForTests(async () => 'available');

            const result = await registry.refreshProjects();
            // Remote project must NOT be purged, and a failed probe must NOT erase the
            // port: another machine being unreachable is not proof its serve is gone.
            expect(result.removed).toHaveLength(0);
            expect(result.resetPorts).toHaveLength(0);

            const projects = await registry.list();
            const remoteEntry = projects.find((p) => p.name === 'Remote Inaccessible');
            expect(remoteEntry).toBeDefined();
            expect(remoteEntry?.port).toBe(4567);
            expect(remoteEntry?.host).toBe('remote.cloud.internal');
        });

        it('preserves remote project with live port during refreshProjects', async () => {
            const remotePath = '/remote/live/path';
            await registry.upsert({
                name: 'Remote Live',
                path: remotePath,
                port: 5000,
                host: 'remote.cloud.internal',
            });

            // Port 5000 is live
            setPortProbeForTests(async (port, host) => {
                if (host === 'remote.cloud.internal' && port === 5000) {
                    return 'in-use';
                }
                return 'available';
            });

            const result = await registry.refreshProjects();
            expect(result.removed).toHaveLength(0);
            expect(result.resetPorts).toHaveLength(0);

            const projects = await registry.list();
            const remoteEntry = projects.find((p) => p.name === 'Remote Live');
            expect(remoteEntry).toBeDefined();
            expect(remoteEntry?.port).toBe(5000);
            expect(remoteEntry?.host).toBe('remote.cloud.internal');
        });
    });

    describe('supervised ledger orphan sweep (1521)', () => {
        it('sweeps orphaned member + project-server entries, prunes reused pids, and handles EPERM and --no-terminate-processes', async () => {
            const { readSupervisorLedger, writeSupervisorLedger } = await import(
                '../../src/services/supervisor-ledger'
            );
            const projectDir = mkdtempSync(join(tmpdir(), 'spur-sweep-proj-'));
            const ledgerPath = join(projectDir, '.spur', 'run', 'supervised.json');
            try {
                await registry.upsert({ name: 'SweepProj', path: projectDir, port: 0 });
                await writeSupervisorLedger(ledgerPath, [
                    {
                        kind: 'project-server',
                        id: projectDir,
                        pid: 4001,
                        startedAt: 't-4001',
                        ownerPid: 9001,
                        ownerStartedAt: 't-9001',
                        startedBy: 'gateway',
                    },
                    {
                        kind: 'member',
                        id: 'worker-orphan',
                        pid: 4002,
                        startedAt: 't-4002',
                        ownerPid: 9001,
                        ownerStartedAt: 't-9001',
                        startedBy: 'supervisor',
                    },
                    {
                        kind: 'member',
                        id: 'worker-reused',
                        pid: 4003,
                        startedAt: 't-4003-old',
                        ownerPid: 9001,
                        ownerStartedAt: 't-9001',
                        startedBy: 'supervisor',
                    },
                    {
                        kind: 'member',
                        id: 'worker-alive',
                        pid: 4004,
                        startedAt: 't-4004',
                        ownerPid: 9002,
                        ownerStartedAt: 't-9002',
                        startedBy: 'supervisor',
                    },
                    {
                        kind: 'member',
                        id: 'worker-eperm',
                        pid: 4005,
                        startedAt: 't-4005',
                        ownerPid: 9001,
                        ownerStartedAt: 't-9001',
                        startedBy: 'supervisor',
                    },
                ]);

                const reader = {
                    read: async (pid: number) => {
                        if (pid === 9001) return null; // dead owner
                        if (pid === 9002) {
                            return { pid: 9002, startedAt: 't-9002', executable: 'bun', parentPid: 1 };
                        }
                        if (pid === 4003) {
                            return { pid: 4003, startedAt: 't-4003-REUSED', executable: 'bun', parentPid: 1 };
                        }
                        if ([4001, 4002, 4004, 4005].includes(pid)) {
                            return { pid, startedAt: `t-${pid}`, executable: 'bun', parentPid: 1 };
                        }
                        return null;
                    },
                };

                const signals: Array<{ pid: number; sig: string }> = [];
                // --no-terminate-processes: reports orphans without signalling or editing the ledger
                const dryResult = await registry.refreshProjects({
                    terminateProcesses: false,
                    identityReader: reader,
                    signalProcess: (pid, sig) => signals.push({ pid, sig }),
                });
                expect(signals).toHaveLength(0);
                expect(dryResult.orphaned?.map((o) => o.id).sort()).toEqual([
                    projectDir,
                    'worker-eperm',
                    'worker-orphan',
                ]);
                expect((await readSupervisorLedger(ledgerPath)).length).toBe(5);

                // Live sweep: terminates 4001 (SIGTERM) and 4002 (SIGKILL after wait), skips 4003 (reused),
                // reports EPERM on 4005 without throwing, and leaves alive 4004 + EPERM 4005 in ledger.
                const aliveSet = new Set([4001, 4002, 4003, 4004, 4005]);
                const sweepResult = await registry.refreshProjects({
                    killTimeoutMs: 5,
                    identityReader: reader,
                    signalProcess: (pid, sig) => {
                        signals.push({ pid, sig });
                        if (pid === 4005) {
                            const err = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
                            throw err;
                        }
                        if (pid === 4001 && sig === 'SIGTERM') aliveSet.delete(pid);
                        if (pid === 4002 && sig === 'SIGKILL') aliveSet.delete(pid);
                    },
                    isAlive: (pid) => aliveSet.has(pid),
                    sleep: async () => {},
                });

                expect(signals.some((s) => s.pid === 4003)).toBe(false);
                expect(sweepResult.terminatedProcesses).toEqual(
                    expect.arrayContaining([
                        { pid: 4001, port: 0, signal: 'SIGTERM' },
                        { pid: 4002, port: 0, signal: 'SIGKILL' },
                    ]),
                );
                expect(sweepResult.orphanErrors).toEqual([
                    {
                        id: 'worker-eperm',
                        kind: 'member',
                        pid: 4005,
                        error: 'operation not permitted',
                    },
                ]);
                const remaining = await readSupervisorLedger(ledgerPath);
                expect(remaining.map((e) => e.id).sort()).toEqual(['worker-alive', 'worker-eperm']);
            } finally {
                rmSync(projectDir, { recursive: true, force: true });
            }
        });

        it('list() is a read: it never signals a live server whose gateway owner has restarted', async () => {
            const { writeSupervisorLedger } = await import('../../src/services/supervisor-ledger');
            const { createPsProcessIdentityReader } = await import('../../src/services/process-identity');
            const projectDir = mkdtempSync(join(tmpdir(), 'spur-list-owner-'));
            const child = Bun.spawn(['sleep', '30'], { stdio: ['ignore', 'ignore', 'ignore'] });
            try {
                const self = await createPsProcessIdentityReader().read(child.pid);
                if (!self) throw new Error('expected a fingerprint for the fixture process');
                await registry.upsert({ name: 'Survivor', path: projectDir, port: 0 });
                await writeSupervisorLedger(join(projectDir, '.spur', 'run', 'supervised.json'), [
                    {
                        kind: 'project-server',
                        id: projectDir,
                        pid: child.pid,
                        startedAt: self.startedAt,
                        ownerPid: 99999999,
                        ownerStartedAt: 'gone',
                        startedBy: 'gateway',
                    },
                ]);
                await registry.list();
                const exited = await Promise.race([child.exited.then(() => true), Bun.sleep(100).then(() => false)]);
                expect(exited).toBe(false);
            } finally {
                child.kill('SIGKILL');
                rmSync(projectDir, { recursive: true, force: true });
            }
        });

        it('orphans a null-owner project-server whose registry port is held by a different process (K46 R4)', async () => {
            const { writeSupervisorLedger } = await import('../../src/services/supervisor-ledger');
            const heldDir = mkdtempSync(join(tmpdir(), 'spur-sweep-held-'));
            const ownDir = mkdtempSync(join(tmpdir(), 'spur-sweep-own-'));
            try {
                await registry.upsert({ name: 'HeldByOther', path: heldDir, port: 4711 });
                await registry.upsert({ name: 'HeldBySelf', path: ownDir, port: 4712 });
                setPortProbeForTests(async (port) => (port === 4711 || port === 4712 ? 'in-use' : 'available'));
                // 4711 is held by an unrelated pid; 4712 by the recorded server itself.
                setProcessHelpersForTests({
                    pidFinder: (port) => (port === 4711 ? 5555 : port === 4712 ? 4102 : undefined),
                });
                const entry = (dir: string, pid: number) => ({
                    kind: 'project-server' as const,
                    id: dir,
                    pid,
                    startedAt: `t-${pid}`,
                    ownerPid: null,
                    ownerStartedAt: null,
                    startedBy: 'cli',
                });
                await writeSupervisorLedger(join(heldDir, '.spur', 'run', 'supervised.json'), [entry(heldDir, 4101)]);
                await writeSupervisorLedger(join(ownDir, '.spur', 'run', 'supervised.json'), [entry(ownDir, 4102)]);
                const reader = {
                    read: async (pid: number) =>
                        pid === 4101 || pid === 4102
                            ? { pid, startedAt: `t-${pid}`, executable: 'bun', parentPid: 1 }
                            : null,
                };

                const result = await registry.refreshProjects({ terminateProcesses: false, identityReader: reader });
                expect(result.orphaned?.map((o) => o.id)).toEqual([heldDir]);
            } finally {
                rmSync(heldDir, { recursive: true, force: true });
                rmSync(ownDir, { recursive: true, force: true });
            }
        });
    });
});
