/**
 * The perf lane's WARM row decision (task 1276 R1, feature G74).
 *
 * Failure modes FIRST, because the row is evidence and a wrongly-`qualified` row is worse than no
 * row at all: an agent with no registered driver, an installed binary whose version the driver was
 * never verified against, a binary whose version cannot be parsed, and a driver whose own
 * `qualify()` refuses. Only then the qualified case. The row must always carry the probed binary
 * path and version (AC1) so a reader can tell WHICH binary was qualified.
 *
 * The pure decision cases supply a driver directly; probe integration cases shell a fixture
 * executable and use the installed driver — no host agent binary, no network, no paid run.
 */
import { describe, expect, spyOn, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmdirSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { redactProbeOutput } from '@gobing-ai/spur-app';
import { getEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { getAgentShim, type TurnSessionDriver } from '@gobing-ai/ts-ai-runner';
import {
    commitFinishedBatchLane,
    gateTimingFromReceipt,
    parsePerfArgs,
    perfModesOf,
    probeWarm,
    scaffoldPerfProject,
    sourceTreeDigest,
    warmRow,
} from './fleet-e2e';

test('batch harness commits only a finished native lane, leaving unfinished writes alone', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'spur-batch-commit-'));
    const git = (...args: string[]) => {
        const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' });
        if (result.status !== 0) throw new Error(result.stderr);
        return result.stdout.trim();
    };
    try {
        git('init', '-q');
        git('config', 'user.name', 'fleet-e2e');
        git('config', 'user.email', 'fleet-e2e@example.invalid');
        writeFileSync(join(directory, 'artifact.json'), '{"result":"ready"}\n');
        expect(await commitFinishedBatchLane(directory, '0001', false)).toBe(false);
        expect(git('status', '--porcelain')).toContain('artifact.json');
        expect(await commitFinishedBatchLane(directory, '0001', true)).toBe(true);
        expect(git('show', 'HEAD:artifact.json')).toBe('{"result":"ready"}');
        expect(git('status', '--porcelain')).toBe('');
        expect(await commitFinishedBatchLane(directory, '0001', true)).toBe(false);
        expect(git('rev-list', '--count', 'HEAD')).toBe('1');
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

/** A driver that refuses every binary — the shape `TURN_SESSION_DRIVERS` has for 1277/1278. */
function refusingDriver(reason: string): TurnSessionDriver {
    return {
        agent: 'codex',
        qualify: () => ({ qualified: false, reason }),
        spawnArgv: () => ({ command: 'codex', args: [] }),
        handshake: async () => null,
        encodeTurn: () => '',
        decode: () => [],
        encodeCancel: () => '',
    } as unknown as TurnSessionDriver;
}

function qualifyingDriver(agent: TurnSessionDriver['agent'] = 'claude'): TurnSessionDriver {
    return {
        agent,
        qualify: () => ({ qualified: true }),
        spawnArgv: () => ({ command: 'claude', args: [] }),
        handshake: async () => null,
        encodeTurn: () => '',
        decode: () => [],
        encodeCancel: () => '',
    } as unknown as TurnSessionDriver;
}

const BINARY = { path: '/opt/homebrew/bin/claude', version: '2.1.308' };

describe('1276 R1: an unsupported warm lane is named, never silently qualified', () => {
    test('an agent with no registered driver records unsupported and names the agent', () => {
        const row = warmRow('codex', { driver: null, binary: BINARY, verifiedVersion: 'unverified' });
        expect(row.status).toBe('unsupported');
        expect(row.reason).toContain("no turn-session driver registered for agent 'codex'");
    });

    test("an installed version the driver refuses keeps the driver's own reason", () => {
        const driver = refusingDriver('codex 0.51.0 is not the qualified version 0.52.0');
        const row = warmRow('codex', {
            driver,
            binary: { path: '/opt/homebrew/bin/codex', version: '0.51.0' },
            verifiedVersion: '0.52.0',
        });
        expect(row.status).toBe('unsupported');
        expect(row.reason).toBe('codex 0.51.0 is not the qualified version 0.52.0');
        // The evidence still says which binary was refused.
        expect(row.binary).toEqual({ path: '/opt/homebrew/bin/codex', version: '0.51.0' });
    });

    test('a binary whose version cannot be probed never qualifies', () => {
        const row = warmRow('claude', {
            driver: qualifyingDriver(),
            binary: { path: '/usr/bin/claude', version: null },
            verifiedVersion: '2.1.308',
        });
        expect(row.status).toBe('unsupported');
        expect(row.qualified).toBe(false);
        expect(row.reason).toContain('version could not be probed');
    });

    test('an absent binary never qualifies', () => {
        const row = warmRow('claude', { driver: qualifyingDriver(), binary: null, verifiedVersion: '2.1.308' });
        expect(row.status).toBe('unsupported');
        expect(row.binary).toBeNull();
    });
});

describe('1283: --modes selects measured lanes and fails loudly on a typo', () => {
    test('an absent --modes measures every lane, in the documented order', () => {
        expect(parsePerfArgs(['--perf']).modes).toEqual(['supervised-cold', 'supervised-warm', 'batch']);
        expect(perfModesOf(undefined)).toEqual(['supervised-cold', 'supervised-warm', 'batch']);
    });

    test('a present-but-empty --modes is a usage error, never an empty receipt (1285)', () => {
        // An unset $MODES or a whitespace value would measure nothing yet still emit a receipt.
        expect(() => perfModesOf([])).toThrow(/--modes expects a csv of/);
        expect(() => parsePerfArgs(['--perf', '--modes', ''])).toThrow(/--modes expects a csv of/);
        expect(() => parsePerfArgs(['--perf', '--modes', '   '])).toThrow(/--modes expects a csv of/);
    });

    test('a repeated lane name dedupes instead of double-running its samples (1285)', () => {
        expect(perfModesOf(['supervised-warm', 'supervised-warm'])).toEqual(['supervised-warm']);
        expect(parsePerfArgs(['--perf', '--modes', 'supervised-cold,supervised-cold,supervised-warm']).modes).toEqual([
            'supervised-cold',
            'supervised-warm',
        ]);
    });

    test('an unknown mode is a usage error, never a silently skipped lane', () => {
        expect(() => perfModesOf(['supervised-warm', 'superwised-warm'])).toThrow(/--modes expects a csv of/);
        expect(perfModesOf(['supervised-warm'])).toEqual(['supervised-warm']);
        // G82 1544 retired the attached-ready lane with the occupant-wait modules.
        expect(() => perfModesOf(['attached-ready'])).toThrow(/--modes expects a csv of/);
        expect(parsePerfArgs(['--perf', '--modes', 'supervised-warm,batch']).modes).toEqual([
            'supervised-warm',
            'batch',
        ]);
    });
});

describe('1276 AC1: a qualified binary is recorded with its path and version', () => {
    test('the qualified row carries binary path, version, driver and verifiedAgainst', () => {
        const row = warmRow('claude', { driver: qualifyingDriver(), binary: BINARY, verifiedVersion: '2.1.308' });
        expect(row.status).toBe('qualified');
        expect(row.qualified).toBe(true);
        expect(row.binary).toEqual({ path: '/opt/homebrew/bin/claude', version: '2.1.308' });
        expect(row.driver).toBe('claude');
        expect(row.verifiedVersion).toBe('2.1.308');
    });
});

// Failure modes for the real probe: a hung command may print a valid version before hanging,
// and a successful command must supply its observed version to the installed driver's qualifier.
// Only the shim's command path is replaced; spawning, parsing and driver qualification are real.
function withVersionBinary(body: string, check: (path: string) => void): void {
    const directory = mkdtempSync(join(tmpdir(), 'spur-warm-probe-'));
    const binary = join(directory, 'claude');
    const command = spyOn(getAgentShim('claude'), 'getVersionCommand');
    try {
        writeFileSync(binary, `#!/bin/sh\n${body}\n`);
        chmodSync(binary, 0o755);
        command.mockReturnValue({ command: binary, args: ['--version'] });
        check(binary);
    } finally {
        command.mockRestore();
        unlinkSync(binary);
        rmdirSync(directory);
    }
}

describe('1276 real version probe and portable receipt evidence', () => {
    test('a timed-out version command refuses even after printing a valid version', () => {
        withVersionBinary("printf '2.1.308\\n'\nexec /bin/sleep 0.3", (path) => {
            const probe = probeWarm('claude', 30);
            expect(probe.binary).toEqual({ path, version: null });
            const row = warmRow('claude', probe);
            expect(row.qualified).toBe(false);
            expect(row.reason).toContain('version could not be probed');
        });
    });

    test('the installed driver qualifies the version parsed from the executable output', () => {
        withVersionBinary("printf 'Claude Code 2.1.308\\n'", (path) => {
            const row = warmRow('claude', probeWarm('claude'));
            expect(row.binary).toEqual({ path, version: '2.1.308' });
            expect(row.verifiedVersion).toBe('2.1.308');
            expect(row.qualified).toBe(true);
        });
    });

    test('repository-local binaries are recorded relative to the repository root', () => {
        const binary = { path: resolve(import.meta.dir, '../../node_modules/.bin/pi'), version: '0.87.1' };
        const row = warmRow('pi', { driver: null, binary, verifiedVersion: '0.87.0' });
        expect(row.binary).toEqual({ path: 'node_modules/.bin/pi', version: '0.87.1' });
        expect(binary.path).toBe(resolve(import.meta.dir, '../../node_modules/.bin/pi'));
    });

    test('a sibling directory sharing the repository prefix is not relativized (home prefix redacted)', () => {
        const path = `${resolve(import.meta.dir, '../..')}-other/node_modules/.bin/pi`;
        const row = warmRow('pi', { driver: null, binary: { path, version: '0.87.1' }, verifiedVersion: null });
        expect(row.binary?.path).toBe(redactProbeOutput(path));
        expect(
            row.binary?.path.endsWith(`${basename(resolve(import.meta.dir, '../..'))}-other/node_modules/.bin/pi`),
        ).toBe(true);
    });

    test('1283 P3: an external binary under a home directory never leaks the operator name', () => {
        const row = warmRow('grok', {
            driver: null,
            binary: { path: '/Users/alice/.local/bin/grok', version: '1.0.0' },
            verifiedVersion: null,
        });
        expect(row.binary).toEqual({ path: '~/.local/bin/grok', version: '1.0.0' });
    });
});

describe('1273 R4: the real-agent lane is opt-in and --agents narrows the columns', () => {
    test('the deterministic lane is the default', () => {
        expect(parsePerfArgs(['--perf']).realAgents).toBe(false);
        expect(parsePerfArgs(['--perf', '--real-agents']).realAgents).toBe(true);
    });

    test('--agents selects columns and defaults to every target', () => {
        expect(parsePerfArgs(['--perf']).agents).toEqual(['claude', 'codex', 'pi']);
        expect(parsePerfArgs(['--perf', '--agents', 'claude']).agents).toEqual(['claude']);
        expect(parsePerfArgs(['--perf', '--agents', 'claude,pi']).agents).toEqual(['claude', 'pi']);
    });

    test('an unknown --agents value fails loudly instead of measuring nothing', () => {
        expect(() => parsePerfArgs(['--perf', '--agents', 'gemini'])).toThrow(/--agents/);
        expect(() => parsePerfArgs(['--perf', '--agents', ''])).toThrow(/--agents/);
    });

    test('--real-agents composes with --trials and --keep', () => {
        const parsed = parsePerfArgs(['--perf', '--real-agents', '--agents', 'claude', '--trials', '2', '--keep']);
        expect(parsed).toMatchObject({ realAgents: true, agents: ['claude'], trials: 2, keep: true });
    });
});

describe('1277 AC1: Pi executable provenance and actual perf executor', () => {
    test('the host Pi identity survives a refusal of the selected executable', () => {
        const directory = mkdtempSync(join(tmpdir(), 'spur-pi-probe-'));
        const hostPi = join(directory, 'pi');
        const command = spyOn(getAgentShim('pi'), 'getVersionCommand');
        const originalWhich = Bun.which;
        const which = spyOn(Bun, 'which');
        try {
            writeFileSync(hostPi, "#!/bin/sh\nprintf '1.4.0\\n'\n");
            chmodSync(hostPi, 0o755);
            command.mockReturnValue({ command: hostPi, args: ['--version'] });
            which.mockImplementation((name, options) => (name === 'pi' ? hostPi : originalWhich(name, options)));
            const row = warmRow('pi', probeWarm('pi'));
            expect(row.qualified).toBe(false);
            expect(row.binary).toEqual({ path: hostPi, version: '1.4.0' });
            expect(row.verifiedVersion).toBe('0.87.1');
            expect(row.provenance).toEqual({ host: { path: hostPi, version: '1.4.0' } });
        } finally {
            command.mockRestore();
            which.mockRestore();
            rmSync(directory, { recursive: true, force: true });
        }
    });

    test('a real Claude column permits only the shell commands needed by its scratch lifecycle', async () => {
        const skip = getEnvVar('SPUR_SKIP_PROJECT_CONFIG');
        const originalWhich = Bun.which;
        const which = spyOn(Bun, 'which').mockImplementation((name) =>
            name === 'claude' ? '/fixture/real-claude' : originalWhich(name),
        );
        let project: Awaited<ReturnType<typeof scaffoldPerfProject>> | undefined;
        try {
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', 'false');
            project = await scaffoldPerfProject('claude', { realAgents: true, batchWorkload: true });
            const settings = JSON.parse(readFileSync(join(project.scratch, '.claude/settings.json'), 'utf8'));
            expect(settings.permissions.allow).toEqual(['Bash(spur *)', 'Bash(git *)', 'Bash(bun *)', 'Skill(sp:*)']);
            expect(settings.permissions.defaultMode).toBe('acceptEdits');
            const launcher = readFileSync(project.stubPath, 'utf8');
            expect(launcher).toContain("exec '/fixture/real-claude'");
            expect(launcher).toContain('--settings');
            expect(launcher).toContain('.claude/settings.json');
            expect(launcher).toContain('--append-system-prompt');
            expect(launcher).toContain('The benchmark harness commits completed lanes');
            expect(launcher).toContain('Receipts are JSON');
            expect(launcher).toContain('workflow variable wbs');
            expect(launcher).toContain(project.scratch);
            expect(JSON.stringify(settings)).not.toContain('bypassPermissions');
            expect(JSON.stringify(settings)).not.toContain('Bash(*)');
            const manifest = JSON.parse(readFileSync(join(project.scratch, 'package.json'), 'utf8'));
            expect(manifest.scripts.check).toBe('bun test tests/benchmark-workload.test.ts');
            expect(
                spawnSync('git', ['ls-files', '.spur/spur.db'], {
                    cwd: project.scratch,
                    encoding: 'utf8',
                }).stdout.trim(),
            ).toBe('');
            expect(
                spawnSync('git', ['ls-files', '.spur/config.yaml'], {
                    cwd: project.scratch,
                    encoding: 'utf8',
                }).stdout.trim(),
            ).toBe('.spur/config.yaml');
            const empty = spawnSync(process.execPath, ['run', 'check'], { cwd: project.scratch });
            expect(empty.status).toBe(1);
            mkdirSync(join(project.scratch, 'results'), { recursive: true });
            const resultPath = join(project.scratch, 'results/0001.json');
            writeFileSync(resultPath, JSON.stringify({ task: '0001', result: 'ready', digest: 'invalid' }));
            expect(spawnSync(process.execPath, ['run', 'check'], { cwd: project.scratch }).status).toBe(1);
            const digest = new Bun.CryptoHasher('sha256').update('0001:ready').digest('hex');
            writeFileSync(resultPath, JSON.stringify({ task: '0001', result: 'ready', digest }));
            expect(spawnSync(process.execPath, ['run', 'check'], { cwd: project.scratch }).status).toBe(0);
        } finally {
            which.mockRestore();
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', skip ?? 'true');
            if (project !== undefined) {
                (await project.openDb()).close();
                rmSync(project.scratch, { recursive: true, force: true });
            }
        }
    }, 20_000);

    test('a real Pi column configures Pi and leaves no Claude stub', async () => {
        const skip = getEnvVar('SPUR_SKIP_PROJECT_CONFIG');
        let project: Awaited<ReturnType<typeof scaffoldPerfProject>> | undefined;
        try {
            // The scratch project's declared fleet is the input under test; global config stays off.
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', 'false');
            project = await scaffoldPerfProject('pi', { realAgents: true });
            const config = readFileSync(join(project.scratch, '.spur/config.yaml'), 'utf8');
            expect(config).toContain('      agent: pi\n');
            expect(config).not.toContain('      agent: claude\n');
            // `Bun.file(...).size` is 0 for a MISSING path too, so the old assertion proved nothing.
            expect(existsSync(project.stubPath)).toBe(false);
            expect(existsSync(join(project.binDir, 'spur'))).toBe(true);
            expect(readFileSync(join(project.binDir, 'spur'), 'utf8')).toContain('apps/cli/src/index.ts');
        } finally {
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', skip ?? 'true');
            if (project !== undefined) {
                (await project.openDb()).close();
                rmSync(project.scratch, { recursive: true, force: true });
            }
        }
    }, 20_000);
});

describe('1331: a real-agent trial starts from a committed scaffold', () => {
    /** HEAD resolves only when the scaffold was committed; an unborn HEAD is the failure mode. */
    const head = (scratch: string): string | null => {
        const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: scratch, encoding: 'utf8' });
        return result.status === 0 ? result.stdout.trim() : null;
    };

    test('the real lane commits the scaffold; the stub lane leaves HEAD unborn', async () => {
        const skip = getEnvVar('SPUR_SKIP_PROJECT_CONFIG');
        const real: Array<Awaited<ReturnType<typeof scaffoldPerfProject>>> = [];
        try {
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', 'false');
            // A real member runs the project's quality gate, whose tree capture fails closed on an
            // unborn HEAD (every scaffold file reads as changed) — the trial can never validate.
            const realLane = await scaffoldPerfProject('pi', { realAgents: true });
            real.push(realLane);
            expect(head(realLane.scratch)).not.toBeNull();
            // The stub lane short-circuits the gate, so its scaffold stays uncommitted.
            const stubLane = await scaffoldPerfProject('pi', { realAgents: false });
            real.push(stubLane);
            expect(head(stubLane.scratch)).toBeNull();
        } finally {
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', skip ?? 'true');
            for (const project of real) {
                (await project.openDb()).close();
                rmSync(project.scratch, { recursive: true, force: true });
            }
        }
    }, 40_000);
});

describe('1555 R13: gate timing and provenance are receipt-backed', () => {
    test('uses the gate runtime and completed timestamp from the copied check receipt', () => {
        expect(
            gateTimingFromReceipt(
                {
                    schemaVersion: 'check-receipt/v1',
                    status: 'PASS',
                    inputDigest: 'sha256:gate-tree',
                    completedAt: '2026-12-08T00:01:10.000Z',
                    queueWaitMs: 75,
                    gateRuntimeMs: 250,
                    checks: [{ id: 'test', status: 'PASS', durationMs: 300 }],
                },
                '.spur/run/0601-check-receipt.json',
                null,
            ),
        ).toEqual({
            status: 'PASS',
            startedAt: '2026-12-08T00:01:09.750Z',
            finishedAt: '2026-12-08T00:01:10.000Z',
            durationMs: 250,
            queueWaitMs: 75,
            timingSource: 'gate-runtime',
            receiptPath: '.spur/run/0601-check-receipt.json',
            treeHash: 'sha256:gate-tree',
        });
    });

    test('falls back to a check row duration and never invents timing for a malformed receipt', () => {
        expect(
            gateTimingFromReceipt(
                {
                    schemaVersion: 'check-receipt/v1',
                    status: 'PASS',
                    inputDigest: 'sha256:gate-tree',
                    completedAt: '2026-12-08T00:01:10.000Z',
                    checks: [{ id: 'test', status: 'PASS', durationMs: 125 }],
                },
                '.spur/run/0601-check-receipt.json',
                'sha256:gate-tree',
            ),
        ).toMatchObject({
            status: 'PASS',
            startedAt: '2026-12-08T00:01:09.875Z',
            finishedAt: '2026-12-08T00:01:10.000Z',
            durationMs: 125,
            queueWaitMs: null,
            timingSource: 'check-row',
            treeHash: 'sha256:gate-tree',
        });
        expect(
            gateTimingFromReceipt(
                { schemaVersion: 'check-receipt/v1', status: 'PASS', completedAt: 'not-a-date', checks: [] },
                '.spur/run/0601-check-receipt.json',
                'sha256:event-tree',
            ),
        ).toMatchObject({
            status: 'BLOCKED',
            startedAt: null,
            finishedAt: null,
            durationMs: null,
            queueWaitMs: null,
            timingSource: null,
            treeHash: 'sha256:event-tree',
        });
    });

    test('keeps measurable timing as raw evidence while blocking a digest-mismatched landing', () => {
        expect(
            gateTimingFromReceipt(
                {
                    schemaVersion: 'check-receipt/v1',
                    status: 'PASS',
                    inputDigest: 'sha256:receipt-tree',
                    completedAt: '2026-12-08T00:01:10.000Z',
                    gateRuntimeMs: 125,
                    checks: [{ id: 'test', status: 'PASS', durationMs: 125 }],
                },
                '.spur/run/0601-check-receipt.json',
                'sha256:event-tree',
            ),
        ).toMatchObject({
            status: 'BLOCKED',
            startedAt: '2026-12-08T00:01:09.875Z',
            finishedAt: '2026-12-08T00:01:10.000Z',
            durationMs: 125,
            timingSource: 'gate-runtime',
            treeHash: 'sha256:receipt-tree',
        });
    });

    test('source provenance changes when a relevant source file is dirty after HEAD', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'spur-source-digest-'));
        try {
            const sourceDir = join(directory, 'scripts/commands');
            const runtimeDir = join(directory, 'packages/app/src');
            mkdirSync(sourceDir, { recursive: true });
            mkdirSync(runtimeDir, { recursive: true });
            for (const name of [
                'fleet-e2e.ts',
                'fleet-e2e-batch-perf.ts',
                'fleet-e2e-batch-perf.test.ts',
                'fleet-e2e-perf.test.ts',
            ]) {
                writeFileSync(join(sourceDir, name), `${name}\nclean\n`);
            }
            writeFileSync(join(runtimeDir, 'runtime.ts'), 'runtime.ts\nclean\n');
            for (const args of [
                ['git', 'init', '-q'],
                ['git', 'config', 'user.name', 'source-digest-test'],
                ['git', 'config', 'user.email', 'source-digest-test@example.invalid'],
                ['git', 'add', 'scripts/commands', 'packages/app/src'],
                ['git', 'commit', '-qm', 'initial'],
            ]) {
                const command = args[0];
                if (command === undefined) throw new Error('source digest test command is empty');
                const result = spawnSync(command, args.slice(1), { cwd: directory, encoding: 'utf8' });
                expect(result.status).toBe(0);
            }
            const clean = await sourceTreeDigest(directory);
            writeFileSync(join(sourceDir, 'fleet-e2e.ts'), 'fleet-e2e.ts\ndirty\n');
            const dirty = await sourceTreeDigest(directory);
            expect(clean).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(dirty).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(dirty).not.toBe(clean);
            writeFileSync(join(sourceDir, 'fleet-e2e-perf.test.ts'), 'fleet-e2e-perf.test.ts\ndirty\n');
            const dirtyTest = await sourceTreeDigest(directory);
            expect(dirtyTest).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(dirtyTest).not.toBe(dirty);
            writeFileSync(join(runtimeDir, 'runtime.ts'), 'runtime.ts\nruntime dirty\n');
            const dirtyRuntime = await sourceTreeDigest(directory);
            expect(dirtyRuntime).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(dirtyRuntime).not.toBe(dirtyTest);
            writeFileSync(join(runtimeDir, 'workflow-handoff-dispatch.ts'), 'untracked runtime source\n');
            const untrackedRuntime = await sourceTreeDigest(directory);
            expect(untrackedRuntime).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(untrackedRuntime).not.toBe(dirtyRuntime);
            mkdirSync(join(directory, '.spur/run'), { recursive: true });
            writeFileSync(join(directory, '.spur/run', 'ignored-output.json'), 'transient output\n');
            expect(await sourceTreeDigest(directory)).toBe(untrackedRuntime);
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });
});
