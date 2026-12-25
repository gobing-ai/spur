import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectRegistry } from '@gobing-ai/spur-app';
import { buildConfigFromEnv, getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../src/index';

// K47 / 1570: `projects add --port <n>` owns the pinned `preferredPort`; `--port 0` clears it and
// every invalid value is refused before the registry is written.

describe('spur projects add --port (pinned preferredPort)', () => {
    let tempDir: string;
    let projectsFile: string;
    let projectPath: string;
    const gatewayPort = buildConfigFromEnv(getEnvVars()).server.gateway.port;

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

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-projects-port-'));
        projectsFile = join(tempDir, 'projects.json');
        projectPath = mkdtempSync(join(tmpdir(), 'spur-port-proj-'));
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
    });

    afterEach(() => {
        removeEnvVar('SPUR_PROJECTS_FILE');
        for (const dir of [tempDir, projectPath]) {
            if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        }
    });

    async function add(argv: string[]): Promise<{ exit: number; text: string }> {
        const mock = createMockOutput();
        const exit = await main(['projects', 'add', projectPath, ...argv], { cwd: tempDir, output: mock.output });
        return { exit, text: mock.getText() };
    }

    it('sets, exposes and clears the pinned port', async () => {
        const set = await add(['--name', 'Pinned', '--port', '3101', '--json']);
        expect(set.exit).toBe(0);
        expect(JSON.parse(set.text).project.preferredPort).toBe(3101);

        const listed = createMockOutput();
        await main(['projects', 'list', '--json'], { cwd: tempDir, output: listed.output });
        const rows = JSON.parse(listed.getText()) as { projects: Array<{ name: string; preferredPort?: number }> };
        expect(rows.projects.find((p) => p.name === 'Pinned')?.preferredPort).toBe(3101);

        const cleared = await add(['--name', 'Pinned', '--port', '0', '--json']);
        expect(cleared.exit).toBe(0);
        const registry = new ProjectRegistry(projectsFile);
        expect((await registry.getByName('Pinned'))?.preferredPort).toBeUndefined();
    });

    it('refuses an out-of-range, gateway-occupied or duplicate pin without writing', async () => {
        const low = await add(['--name', 'Low', '--port', '80']);
        expect(low.exit).toBe(1);
        expect(low.text).toContain('1024');

        const high = await add(['--name', 'High', '--port', '70000']);
        expect(high.exit).toBe(1);
        expect(high.text).toContain('65535');

        const gateway = await add(['--name', 'GatewayClash', '--port', String(gatewayPort)]);
        expect(gateway.exit).toBe(1);
        expect(gateway.text).toContain(String(gatewayPort));
        expect(existsSync(projectsFile)).toBe(false);

        const malformed = await add(['--name', 'Malformed', '--port', 'abc']);
        expect(malformed.exit).toBe(1);
        expect(malformed.text).toContain('Invalid --port');
        expect(existsSync(projectsFile)).toBe(false);

        expect((await add(['--name', 'Pinned', '--port', '3101'])).exit).toBe(0);
        const otherPath = mkdtempSync(join(tmpdir(), 'spur-port-other-'));
        try {
            const dup = createMockOutput();
            const dupExit = await main(['projects', 'add', otherPath, '--name', 'Other', '--port', '3101'], {
                cwd: tempDir,
                output: dup.output,
            });
            expect(dupExit).toBe(1);
            expect(dup.getText()).toContain('3101');
            const registry = new ProjectRegistry(projectsFile);
            expect((await registry.getByName('Other'))?.preferredPort).toBeUndefined();
        } finally {
            rmSync(otherPath, { recursive: true, force: true });
        }
    });

    it('refuses a pin on a remote entry', async () => {
        const mock = createMockOutput();
        const exit = await main(
            ['projects', 'add', '/srv/remote', '--name', 'Remote', '--host', 'remote.example', '--port', '3101'],
            { cwd: tempDir, output: mock.output },
        );
        expect(exit).toBe(1);
    });
});
