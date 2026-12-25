import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    normalizeProjectPath,
    ProjectRegistry,
    setDetachedServeSpawnForTests,
    setPortProbeForTests,
    setProcessHelpersForTests,
    setProjectStopFetchForTests,
} from '@gobing-ai/spur-app';
import { removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../src/index';

// K47 / 1569: `projects start --all` and `projects stop --all` drive every LOCAL registry entry
// through the same ownership-verified services as the single-target verbs; remote entries are
// reported `skipped` and never probed or signaled.

describe('spur projects --all fleet lifecycle', () => {
    let tempDir: string;
    let projectsFile: string;
    const projectDirs: string[] = [];
    const origAllocate = ProjectRegistry.prototype.allocatePort;

    const createdProject = (name: string): string => {
        const dir = mkdtempSync(join(tmpdir(), `spur-all-${name}-`));
        projectDirs.push(dir);
        return dir;
    };

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-projects-all-test-'));
        projectsFile = join(tempDir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
    });

    afterEach(() => {
        setPortProbeForTests(undefined);
        setProcessHelpersForTests(undefined);
        setProjectStopFetchForTests(undefined);
        setDetachedServeSpawnForTests(undefined);
        ProjectRegistry.prototype.allocatePort = origAllocate;
        removeEnvVar('SPUR_PROJECTS_FILE');
        for (const dir of [tempDir, ...projectDirs.splice(0)]) {
            if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        }
    });

    function createMockOutput() {
        let outputText = '';
        return {
            output: {
                write: (msg: string) => {
                    outputText += `${msg}\n`;
                },
                error: (msg: string) => {
                    outputText += `${msg}\n`;
                },
            },
            getText: () => outputText,
        };
    }

    /** Identity probes keyed by port: `spur` + exact project path for owned ports, nginx for foreign. */
    function identityFetchByPort(owned: Record<number, string>): typeof fetch {
        return (async (input: string | URL) => {
            const url = new URL(String(input));
            const port = Number(url.port);
            const path = owned[port];
            const body =
                path !== undefined
                    ? url.pathname === '/api/health'
                        ? { status: 'ok', service: 'spur' }
                        : { name: `p${port}`, path: normalizeProjectPath(path) }
                    : url.pathname === '/api/health'
                      ? { status: 'ok', service: 'nginx' }
                      : { error: 'Not Found' };
            return { ok: true, status: 200, json: async () => body } as unknown as Response;
        }) as unknown as typeof fetch;
    }

    interface BatchJson {
        ok: boolean;
        results: Array<{ name: string; host: string; outcome: string; port?: number; reason?: string }>;
    }

    async function seed(entries: Array<{ name: string; path: string; port?: number; host?: string }>) {
        const registry = new ProjectRegistry(projectsFile);
        for (const entry of entries) {
            await registry.upsert({ name: entry.name, path: entry.path, port: entry.port ?? 0, host: entry.host });
        }
    }

    async function readRegistry() {
        return new ProjectRegistry(projectsFile).list();
    }

    it('stop --all stops every local project, skips remote entries and exits 0 (R1)', async () => {
        const alpha = createdProject('alpha');
        const beta = createdProject('beta'); // stale port, no listener
        const gamma = createdProject('gamma'); // already stopped
        const live = new Set([3611]);
        const signals: Array<{ pid: number; signal: string }> = [];
        setPortProbeForTests(async (port) => (live.has(port) ? 'in-use' : 'available'));
        setProcessHelpersForTests({
            pidFinder: (port) => (port === 3611 ? 61001 : undefined),
            processKiller: (pid, signal) => {
                signals.push({ pid, signal });
                if (signal === 'SIGTERM') live.delete(3611);
                return true;
            },
        });
        setProjectStopFetchForTests(identityFetchByPort({ 3611: alpha }));

        await seed([
            { name: 'Alpha', path: alpha, port: 3611 },
            { name: 'Beta', path: beta, port: 3612 },
            { name: 'Gamma', path: gamma, port: 0 },
            { name: 'RemoteOne', path: '/srv/remote-one', port: 4100, host: 'remote.example' },
        ]);

        const mock = createMockOutput();
        const exit = await main(['projects', 'stop', '--all', '--json'], { cwd: tempDir, output: mock.output });
        expect(exit).toBe(0);
        const parsed = JSON.parse(mock.getText()) as BatchJson;
        expect(parsed.ok).toBe(true);
        expect(parsed.results.map((r) => `${r.name}:${r.outcome}`)).toEqual([
            'Alpha:stopped',
            'Beta:stopped',
            'Gamma:stopped',
            'RemoteOne:skipped',
        ]);
        expect(signals).toEqual([{ pid: 61001, signal: 'SIGTERM' }]);

        const after = await readRegistry();
        expect(after.find((p) => p.name === 'Alpha')?.port).toBe(0);
        expect(after.find((p) => p.name === 'Beta')?.port).toBe(0);
        // A remote entry is another machine's serve: never probed, never signaled, port kept.
        expect(after.find((p) => p.name === 'RemoteOne')?.port).toBe(4100);

        // Text mode prints exactly one line per registry entry.
        const stopText = createMockOutput();
        const textExit = await main(['projects', 'stop', '--all'], { cwd: tempDir, output: stopText.output });
        expect(textExit).toBe(0);
        const lines = stopText
            .getText()
            .split('\n')
            .filter((line) => line.trim().length > 0);
        expect(lines).toHaveLength(4);
        expect(lines[0]).toContain('stopped Alpha');
        expect(lines[3]).toContain('skipped RemoteOne');
    });

    it('stop --all continues past a refused stop, keeps its port and exits 1 (R2)', async () => {
        const foreign = createdProject('foreign');
        const owned = createdProject('owned');
        const live = new Set([3613, 3614]);
        setPortProbeForTests(async (port) => (live.has(port) ? 'in-use' : 'available'));
        setProcessHelpersForTests({
            pidFinder: (port) => (port === 3614 ? 61002 : port === 3613 ? 61003 : undefined),
            processKiller: (pid, signal) => {
                if (pid === 61002 && signal === 'SIGTERM') live.delete(3614);
                return true;
            },
        });
        setProjectStopFetchForTests(identityFetchByPort({ 3614: owned }));

        await seed([
            { name: 'Foreign', path: foreign, port: 3613 },
            { name: 'Owned', path: owned, port: 3614 },
        ]);

        const mock = createMockOutput();
        const exit = await main(['projects', 'stop', '--all', '--json'], { cwd: tempDir, output: mock.output });
        expect(exit).toBe(1);
        const parsed = JSON.parse(mock.getText()) as BatchJson;
        expect(parsed.ok).toBe(false);
        const byName = new Map(parsed.results.map((r) => [r.name, r]));
        expect(byName.get('Foreign')?.outcome).toBe('failed');
        expect(byName.get('Foreign')?.reason).toContain('not a Spur server');
        expect(byName.get('Owned')?.outcome).toBe('stopped');

        const after = await readRegistry();
        expect(after.find((p) => p.name === 'Foreign')?.port).toBe(3613);
        expect(after.find((p) => p.name === 'Owned')?.port).toBe(0);
    });

    it('start --all starts stopped projects, reports alreadyRunning and skips remote entries (R3)', async () => {
        const stopped = createdProject('stopped');
        const running = createdProject('running');
        const live = new Set([3615]);
        setPortProbeForTests(async (port) => (live.has(port) ? 'in-use' : 'available'));
        ProjectRegistry.prototype.allocatePort = async () => {
            live.add(3616);
            return 3616;
        };
        const spawns: string[][] = [];
        setDetachedServeSpawnForTests((cmd) => {
            spawns.push(cmd);
            return { exitCode: null, unref: () => {} };
        });

        await seed([
            { name: 'Stopped', path: stopped, port: 0 },
            { name: 'Running', path: running, port: 3615 },
            { name: 'RemoteTwo', path: '/srv/remote-two', port: 4101, host: 'remote.example' },
        ]);

        const mock = createMockOutput();
        const exit = await main(['projects', 'start', '--all', '--json'], { cwd: tempDir, output: mock.output });
        expect(exit).toBe(0);
        const parsed = JSON.parse(mock.getText()) as BatchJson;
        expect(parsed.ok).toBe(true);
        const byName = new Map(parsed.results.map((r) => [r.name, r]));
        expect(byName.get('Stopped')?.outcome).toBe('started');
        expect(byName.get('Stopped')?.port).toBe(3616);
        expect(byName.get('Running')?.outcome).toBe('alreadyRunning');
        expect(byName.get('RemoteTwo')?.outcome).toBe('skipped');
        expect(spawns).toHaveLength(1);
        expect(spawns[0]).toContain('3616');
    });

    it('start --all exits 1 when a local start fails while the remaining starts still run (R3)', async () => {
        const broken = createdProject('broken');
        const good = createdProject('good');
        const live = new Set<number>();
        setPortProbeForTests(async (port) => (live.has(port) ? 'in-use' : 'available'));
        ProjectRegistry.prototype.allocatePort = async () => 3618;
        let spawns = 0;
        setDetachedServeSpawnForTests(() => {
            spawns += 1;
            // The first serve cannot be launched; the second becomes live so its health poll passes.
            if (spawns === 1) throw new Error('spawn exploded');
            live.add(3618);
            return { exitCode: null, unref: () => {} };
        });

        await seed([
            { name: 'Broken', path: broken, port: 0 },
            { name: 'Good', path: good, port: 0 },
        ]);

        const mock = createMockOutput();
        const exit = await main(['projects', 'start', '--all', '--json'], { cwd: tempDir, output: mock.output });
        expect(exit).toBe(1);
        const parsed = JSON.parse(mock.getText()) as BatchJson;
        const byName = new Map(parsed.results.map((r) => [r.name, r]));
        expect(byName.get('Broken')?.outcome).toBe('failed');
        expect(byName.get('Good')?.outcome).toBe('started');
        expect(spawns).toBe(2);
    });

    it('refuses --all combined with a target, --port or --gateway before any side effect (R4)', async () => {
        const alpha = createdProject('alpha');
        let spawns = 0;
        setDetachedServeSpawnForTests(() => {
            spawns += 1;
            return { exitCode: null, unref: () => {} };
        });
        setPortProbeForTests(async () => 'in-use');
        setProcessHelpersForTests({
            pidFinder: () => 61004,
            processKiller: () => {
                throw new Error('must not signal on a refused combination');
            },
        });
        setProjectStopFetchForTests(identityFetchByPort({ 3619: alpha }));
        await seed([{ name: 'Alpha', path: alpha, port: 3619 }]);

        const cases: Array<{ argv: string[]; mention: string }> = [
            { argv: ['projects', 'stop', '--all', 'Alpha'], mention: '--all' },
            { argv: ['projects', 'start', '--all', 'Alpha'], mention: '--all' },
            { argv: ['projects', 'start', '--all', '--port', '3999'], mention: '--port' },
            { argv: ['projects', 'start', '--all', '--gateway'], mention: '--gateway' },
        ];
        for (const { argv, mention } of cases) {
            const mock = createMockOutput();
            const exit = await main(argv, { cwd: tempDir, output: mock.output });
            expect(exit).toBe(1);
            expect(mock.getText()).toContain(mention);
        }
        expect(spawns).toBe(0);
        const after = await readRegistry();
        expect(after.find((p) => p.name === 'Alpha')?.port).toBe(3619);
    });

    it('reports an empty registry as an empty success and still requires a target without --all', async () => {
        const mock = createMockOutput();
        const exit = await main(['projects', 'stop', '--all', '--json'], { cwd: tempDir, output: mock.output });
        expect(exit).toBe(0);
        expect(JSON.parse(mock.getText())).toEqual({ ok: true, results: [] });

        const bare = createMockOutput();
        const bareExit = await main(['projects', 'stop'], { cwd: tempDir, output: bare.output });
        expect(bareExit).toBe(1);
        expect(bare.getText()).toContain('--all');

        const startBare = createMockOutput();
        const startBareExit = await main(['projects', 'start'], { cwd: tempDir, output: startBare.output });
        expect(startBareExit).toBe(1);
        expect(startBare.getText()).toContain('missing required argument <target>');
    });

    it('restart-daemon stops every project serve after rebuilding (R5)', () => {
        const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        const script = pkg.scripts['restart-daemon'] ?? '';
        expect(script).toContain('projects stop --all');
        expect(script).not.toContain('projects stop .');
        // Stop before the kickstart: the new gateway must never adopt a serve still on the old build.
        expect(script.indexOf('build:daemon')).toBeLessThan(script.indexOf('projects stop --all'));
        expect(script.indexOf('projects stop --all')).toBeLessThan(script.indexOf('launchctl kickstart'));
        // A refused stop must not block the gateway restart.
        expect(script).toMatch(/\(bun run [^)]*projects stop --all \|\| /);
        // A login session that never registered the agent must not turn the restart into exit 113:
        // `kickstart` only addresses a loaded label, so the plist bootstrap follows as the fallback.
        expect(script).toMatch(/launchctl kickstart -k [^|]*\|\| launchctl bootstrap gui\/\$\(id -u\) /);
        // The rebuilt bundle is only what the agent serves when the plist names it; say so otherwise.
        expect(script).toContain('apps/cli/spur.js');
        expect(script.indexOf('launchctl print')).toBeGreaterThan(script.indexOf('launchctl bootstrap'));
    });

    it('restart rolls the current project through the registry, not a foreground serve', () => {
        const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', '..', '..', 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        const script = pkg.scripts.restart ?? '';
        expect(script).toContain('projects stop . && ');
        expect(script).toContain('projects start .');
        expect(script).not.toContain('self serve');
        expect(script.trimEnd().endsWith('&')).toBe(false);
    });
});
