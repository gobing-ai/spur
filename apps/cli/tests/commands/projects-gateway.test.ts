import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setDetachedServeSpawnForTests, setPortProbeForTests, setProcessHelpersForTests } from '@gobing-ai/spur-app';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../src/index';

// `projects start --gateway` (1522 R2) delegates to the detached supervisor path: this drives the
// CLI seam end-to-end with a stubbed spawn and port probe, so the command's own JSON/text output
// and argument handling are covered without starting a real gateway.

describe('spur projects start --gateway CLI', () => {
    let tempDir: string;
    let home: string;
    let prevHome: string | undefined;
    let prevGatewayPort: string | undefined;
    let prevPlatform: PropertyDescriptor | undefined;

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-projects-gateway-cli-'));
        home = mkdtempSync(join(tmpdir(), 'spur-projects-gateway-home-'));
        prevHome = getEnvVar('HOME');
        prevGatewayPort = getEnvVar('SPUR_GATEWAY_PORT');
        prevPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
        setEnvVar('HOME', home);
        // Skip the macOS LaunchAgent probe: this test asserts the supervisor spawn/output path,
        // not the host's installed launchd state.
        Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    });

    afterEach(() => {
        setPortProbeForTests(undefined);
        setProcessHelpersForTests(undefined);
        setDetachedServeSpawnForTests(undefined);
        if (prevPlatform !== undefined) Object.defineProperty(process, 'platform', prevPlatform);
        if (prevHome === undefined) removeEnvVar('HOME');
        else setEnvVar('HOME', prevHome);
        if (prevGatewayPort === undefined) removeEnvVar('SPUR_GATEWAY_PORT');
        else setEnvVar('SPUR_GATEWAY_PORT', prevGatewayPort);
        for (const dir of [tempDir, home]) {
            if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
        }
    });

    function createMockOutput() {
        let outputText = '';
        return {
            output: {
                write: (msg: string) => {
                    outputText += msg;
                },
                error: (msg: string) => {
                    outputText += `${msg}\n`;
                },
            },
            getText: () => outputText,
        };
    }

    function freePort(): number {
        const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') });
        const port = probe.port;
        probe.stop(true);
        if (port === undefined) throw new Error('probe server did not bind a TCP port');
        return port;
    }

    function armGatewaySpawn(port: number): string[][] {
        const spawned: string[][] = [];
        setPortProbeForTests(async () => 'available');
        setProcessHelpersForTests({ pidFinder: () => undefined });
        setDetachedServeSpawnForTests((cmd) => {
            spawned.push(cmd);
            // The spawned gateway becomes live on the first poll tick.
            setPortProbeForTests(async (candidate) => (candidate === port ? 'in-use' : 'available'));
            return { exitCode: null, unref: () => {} };
        });
        return spawned;
    }

    it('starts detached in text mode using the configured gateway port', async () => {
        const port = freePort();
        setEnvVar('SPUR_GATEWAY_PORT', String(port));
        const spawned = armGatewaySpawn(port);

        const mock = createMockOutput();
        const exit = await main(['projects', 'start', '--gateway'], { cwd: tempDir, output: mock.output });
        expect(exit).toBe(0);
        expect(spawned).toHaveLength(1);
        expect(spawned[0]).toContain('--gateway');
        expect(spawned[0]).toContain('--port');
        expect(spawned[0]).toContain(String(port));
        expect(mock.getText()).toContain(`Gateway started at http://127.0.0.1:${port}`);
    });

    it('prints the gateway envelope in JSON mode with an explicit --port', async () => {
        const port = freePort();
        const spawned = armGatewaySpawn(port);

        const mock = createMockOutput();
        const exit = await main(['projects', 'start', '--gateway', '--port', String(port), '--json'], {
            cwd: tempDir,
            output: mock.output,
        });
        expect(exit).toBe(0);
        expect(spawned).toHaveLength(1);
        const parsed = JSON.parse(mock.getText()) as {
            ok: boolean;
            gateway: { port: number; pid: number | null };
            running: boolean;
            url: string;
        };
        expect(parsed).toMatchObject({
            ok: true,
            gateway: { port, pid: null },
            running: true,
            url: `http://127.0.0.1:${port}`,
        });
    });
});
