import { describe, expect, spyOn, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getEnvVar, getEnvVars, setEnvVar } from '@gobing-ai/spur-config';
import { scaffoldPerfProject, sourceTreeDigest } from './fleet-e2e';
import { batchFixtureDigest, runBatchPerf, runForegroundConvergencePerf } from './fleet-e2e-batch-perf';

// A wall-clock ratio is only meaningful on an uncontended machine, so the real measurement lives in
// the serial heavy lane, not the --parallel=2 suite where sibling tests skew it past the 0.6 target.
describe('G76 1346 — batch perf lane (real run)', () => {
    test('the lane measures a real serial and parallel run and writes the receipt', async () => {
        // A temp out dir: the measurement writes a receipt, and a test must not rewrite the
        // committed report in docs/reports.
        // A 2 s turn leaves the fixture's fixed git+gate overhead (~1 s) competing with the 0.6
        // margin, so a contended CI runner crossed the target while the writers still overlapped
        // (run 48198903258). 4 s per turn — still far below a real pipeline turn of minutes —
        // makes that fixed cost a small share, so the ratio measures concurrency, not runner speed.
        const { receipt, exitCode } = await runBatchPerf({
            outDir: mkdtempSync(join(tmpdir(), 'batch-perf-')),
            memberWorkMs: 4_000,
        });
        expect(exitCode).toBe(0);
        // Four tasks in waves of two land in half the serial wall time, plus orchestration overhead.
        expect(receipt.serialWallMs).toBeGreaterThan(receipt.parallelWallMs);
        expect(receipt.ratio).not.toBeNull();
        expect(receipt.tasks).toHaveLength(4);
        // The lane's whole point: two writers land four tasks inside the 0.6 target.
        expect(receipt.pass).toBe(true);
        expect(receipt.gateShardingFlag).toBe(false);
        for (const window of receipt.tasks) expect(window.integratedAt >= window.receiptAt).toBe(true);
        expect(receipt.gateShare).toBeGreaterThan(0);
        expect(receipt.maxWriters).toBe(2);
        expect(batchFixtureDigest(['0601'], 1, 1)).toStartWith('sha256:');
    }, 120_000);

    test('G81 1514 R3: foreground loop serial <= 1.05x old serial and parallel <= 0.60x new serial', async () => {
        // Gitignored run dir: see fleet-e2e-turn-perf.heavy.test.ts (tracked writes break the verify fingerprint).
        const outPath = resolve(import.meta.dir, '../../.spur/run/g81-batch-convergence-perf.json');
        const report = await runForegroundConvergencePerf({ outPath });
        expect(report.trials).toHaveLength(3);
        expect(report.ratios.serialVsOld).toBeLessThanOrEqual(1.05);
        expect(report.ratios.parallelVsNewSerial).toBeLessThanOrEqual(0.6);
        expect(report.pass).toBe(true);
    }, 120_000);
});

describe('1555 R13 — full-gate execution audit', () => {
    test('a real Claude column audits every full gate and keeps scratch permissions narrow', async () => {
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
            const gateProject = project;
            const check = (prefix: string[] = []) =>
                spawnSync(join(gateProject.binDir, 'spur'), [...prefix, 'self', 'exec', 'check'], {
                    cwd: gateProject.scratch,
                    env: { ...getEnvVars(), PATH: `${gateProject.binDir}:${getEnvVar('PATH') ?? ''}` },
                });
            const empty = spawnSync(process.execPath, ['run', 'check'], { cwd: project.scratch });
            expect(empty.status).toBe(1);
            mkdirSync(join(project.scratch, 'results'), { recursive: true });
            const resultPath = join(project.scratch, 'results/0001.json');
            writeFileSync(resultPath, JSON.stringify({ task: '0001', result: 'ready', digest: 'invalid' }));
            expect(check().status).toBe(1);
            const digest = new Bun.CryptoHasher('sha256').update('0001:ready').digest('hex');
            writeFileSync(resultPath, JSON.stringify({ task: '0001', result: 'ready', digest }));
            expect(check(['--no-logo']).status).toBe(0);
            expect(
                spawnSync(join(gateProject.binDir, 'spur'), ['--no-logo', '--version'], {
                    cwd: gateProject.scratch,
                    env: { ...getEnvVars(), PATH: `${gateProject.binDir}:${getEnvVar('PATH') ?? ''}` },
                }).status,
            ).toBe(0);
            const audit = readFileSync(join(project.scratch, '.spur/run/full-gate-executions.jsonl'), 'utf8')
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line));
            const finished = audit.filter((row) => row.finishedAt !== null);
            expect(audit).toHaveLength(4);
            expect(finished.map((row) => row.exitCode)).toEqual([1, 0]);
            expect(finished.every((row) => row.command.join(' ') === 'self exec check')).toBe(true);
            expect(finished.every((row) => Date.parse(row.finishedAt) >= Date.parse(row.startedAt))).toBe(true);
            const artifactDir = resolve(import.meta.dir, '../../.spur/run/e2e');
            mkdirSync(artifactDir, { recursive: true });
            writeFileSync(
                join(artifactDir, '1555-full-gate-audit.json'),
                `${JSON.stringify(
                    {
                        kind: 'full-gate-audit-e2e',
                        qualificationPass: null,
                        sourceTreeDigest: await sourceTreeDigest(resolve(import.meta.dir, '../..')),
                        repeatCommand:
                            'bun --config=bunfig.heavy.toml test scripts/commands/fleet-e2e-batch-perf.heavy.test.ts --test-name-pattern "audits every full gate"',
                        executions: audit,
                    },
                    null,
                    4,
                )}\n`,
            );
        } finally {
            which.mockRestore();
            setEnvVar('SPUR_SKIP_PROJECT_CONFIG', skip ?? 'true');
            if (project !== undefined) {
                (await project.openDb()).close();
                rmSync(project.scratch, { recursive: true, force: true });
            }
        }
    }, 20_000);
});
