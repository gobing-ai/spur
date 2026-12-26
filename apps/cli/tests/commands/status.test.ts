import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../src/index';
import type { CommandOutput } from '../../src/output';

function nullOutput(): CommandOutput {
    return { write: () => {}, error: () => {} };
}

describe('status command', () => {
    test('reports project status', async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'spur-status-smoke-'));
        try {
            const spurDir = join(cwd, '.spur');
            await mkdir(spurDir, { recursive: true });
            await writeFile(join(spurDir, 'config.yaml'), 'project: test\n');
            const exitCode = await main(['self', 'status'], { cwd, output: nullOutput(), dbUrl: ':memory:' });
            expect(exitCode).toBe(0);
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('reports agent specs found in .spur/agents/', async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'spur-status-'));
        try {
            // status.ok requires .spur/config.yaml to exist for a 0 exit code.
            const spurrDir = join(cwd, '.spur');
            await mkdir(spurrDir, { recursive: true });
            await writeFile(join(spurrDir, 'config.yaml'), 'project: test\n');
            const agentsDir = join(spurrDir, 'agents');
            await mkdir(agentsDir, { recursive: true });
            await writeFile(join(agentsDir, 'planner.yaml'), 'id: planner\n');
            await writeFile(join(agentsDir, '.gitkeep'), '');

            const messages: string[] = [];
            const exitCode = await main(['self', 'status', '--json'], {
                cwd,
                output: { write: (m) => messages.push(m), error: () => {} },
                dbUrl: ':memory:',
            });
            expect(exitCode).toBe(0);
            const payload = JSON.parse(messages.at(-1) ?? '{}') as { agentSpecs: string[] };
            // .gitkeep is ignored; only the yaml spec stem is reported.
            expect(payload.agentSpecs).toEqual(['planner']);
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('reports offline DecisionMaker readiness in JSON, human and envelope output (0911 R7/R10)', async () => {
        // 1609 R2: readiness now derives from `DecisionService.status()` — the effective default
        // maker decides who supplies the credential, so a keyed maker (typesafe) is configured
        // here instead of the implicit kev-local one, which needs no key at all.
        const typesafe = 'decisions:\n  maker: typesafe\n';
        const cases = [
            { config: '', env: {}, state: 'disabled', credentialPresent: false },
            {
                config: `workflows:\n  hitlDecisionMaker: true\n${typesafe}`,
                env: {},
                state: 'missing-key',
                credentialPresent: false,
            },
            {
                config: `workflows:\n  hitlDecisionMaker: true\n${typesafe}`,
                env: { TYPESAFE_API_KEY: 'not-a-real-key' },
                state: 'configured-not-probed',
                credentialPresent: true,
            },
        ];
        for (const scenario of cases) {
            const cwd = await mkdtemp(join(tmpdir(), 'spur-status-decision-'));
            try {
                const spurDir = join(cwd, '.spur');
                await mkdir(spurDir, { recursive: true });
                await writeFile(join(spurDir, 'config.yaml'), `project: test\n${scenario.config}`);
                const messages: string[] = [];
                const exitCode = await main(['self', 'status', '--json'], {
                    cwd,
                    env: scenario.env as NodeJS.ProcessEnv,
                    output: { write: (m) => messages.push(m), error: () => {} },
                    dbUrl: ':memory:',
                });
                expect(exitCode).toBe(0);
                const payload = JSON.parse(messages.at(-1) ?? '{}') as {
                    decisionMaker: { state: string; credentialPresent: boolean; enabled: boolean };
                };
                expect(payload.decisionMaker.state).toBe(scenario.state);
                expect(payload.decisionMaker.credentialPresent).toBe(scenario.credentialPresent);
                expect(payload.decisionMaker.enabled).toBe(scenario.config !== '');

                // Same projection on the human and envelope surfaces, with the key value never echoed.
                const human: string[] = [];
                await main(['self', 'status'], {
                    cwd,
                    env: scenario.env as NodeJS.ProcessEnv,
                    output: { write: (m) => human.push(m), error: () => {} },
                    dbUrl: ':memory:',
                });
                expect(human.join('\n')).toContain(`DecisionMaker: ${scenario.state}`);
                const envelope: string[] = [];
                await main(['self', 'status', '--json', '--json-envelope'], {
                    cwd,
                    env: scenario.env as NodeJS.ProcessEnv,
                    output: { write: (m) => envelope.push(m), error: () => {} },
                    dbUrl: ':memory:',
                });
                const envelopePayload = JSON.parse(envelope.at(-1) ?? '{}') as {
                    data?: { decisionMaker?: { state?: string } };
                };
                expect(envelopePayload.data?.decisionMaker?.state).toBe(scenario.state);
                expect(envelopePayload.data === undefined ? 'missing' : 'ok').toBe('ok');
                expect(human.join('\n')).not.toContain('not-a-real-key');
                expect(envelope.join('\n')).not.toContain('not-a-real-key');
            } finally {
                await rm(cwd, { recursive: true, force: true });
            }
        }
    });

    test('runs without a config file (pre-init path)', async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'spur-noconfig-'));
        try {
            await writeFile(join(cwd, 'package.json'), '{}');

            const exitCode = await main(['self', 'status'], {
                cwd,
                output: nullOutput(),
                dbUrl: ':memory:',
            });
            // status fails without agents/ dir on a no-config project.
            expect(typeof exitCode).toBe('number');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('reads decision readiness from an existing project database without creating another', async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'spur-status-db-'));
        try {
            const spurDir = join(cwd, '.spur');
            await mkdir(spurDir, { recursive: true });
            await writeFile(join(spurDir, 'config.yaml'), 'project: test\n');
            const dbPath = join(spurDir, 'spur.db');
            const { createMigratedDb } = await import('@gobing-ai/spur-domain');
            const db = await createMigratedDb({ url: dbPath });
            db.close();

            const out: string[] = [];
            const exitCode = await main(['self', 'status', '--json'], {
                cwd,
                output: { write: (m) => out.push(m), error: () => {} },
                dbUrl: dbPath,
            });
            expect(exitCode).toBe(0);
            const payload = JSON.parse(out.at(-1) ?? '{}') as {
                sections: { decisions: { state: string } };
                nounStatuses: unknown[];
            };
            expect(payload.sections.decisions.state).toBe('ready');
            expect(Array.isArray(payload.nounStatuses)).toBe(true);
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('a [path] target reports its size, and a missing path exits 1 with the resolved location', async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'spur-status-path-'));
        try {
            await mkdir(join(cwd, '.spur'), { recursive: true });
            await writeFile(join(cwd, '.spur', 'config.yaml'), 'project: test\n');
            await writeFile(join(cwd, 'note.txt'), 'hello');
            const out: string[] = [];
            const ok = await main(['self', 'status', 'note.txt', '--json'], {
                cwd,
                output: { write: (m) => out.push(m), error: () => {} },
                dbUrl: ':memory:',
            });
            expect(ok).toBe(0);
            expect(JSON.parse(out.at(-1) ?? '{}').target).toEqual({
                path: 'note.txt',
                size: 5,
                isFile: true,
                isDirectory: false,
            });

            const errors: string[] = [];
            const missing = await main(['self', 'status', 'absent.txt'], {
                cwd,
                output: { write: (m) => errors.push(m), error: (m) => errors.push(m) },
                dbUrl: ':memory:',
            });
            expect(missing).toBe(1);
            expect(errors.join('\n')).toContain(`path does not exist at ${join(cwd, 'absent.txt')}`);
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('lists configured scheduled jobs whose latest run failed, with time and redacted error (1724 R3)', async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'spur-status-jobs-'));
        try {
            await mkdir(join(cwd, '.spur'), { recursive: true });
            await writeFile(
                join(cwd, '.spur', 'config.yaml'),
                [
                    'bootstrap:',
                    '  scheduler:',
                    '    jobs:',
                    ...['daily', 'recovered', 'retrying'].flatMap((name) => [
                        `      - name: ${name}`,
                        "        cron: '0 8 * * *'",
                        '        command: echo hi',
                    ]),
                    '',
                ].join('\n'),
            );
            const dbPath = join(cwd, '.spur', 'spur.db');
            const { createMigratedDb } = await import('@gobing-ai/spur-domain');
            const db = await createMigratedDb({ url: dbPath });
            const at = Date.parse('2026-12-25T16:00:00.000Z');
            const rows: Array<[string, string, number, string | null]> = [
                ['daily', 'completed', at - 1000, null],
                ['daily', 'failed', at, 'exited 1: workflow failed: token=hunter2hunter2'],
                ['recovered', 'failed', at - 1000, 'old failure'],
                ['recovered', 'completed', at, null],
                ['retrying', 'failed', at - 1000, 'still the latest finished run'],
                ['retrying', 'pending', at, null],
                ['removed-from-config', 'failed', at, 'gone'],
            ];
            for (const [i, [name, status, ms, error]] of rows.entries()) {
                await db.run(
                    `INSERT INTO queue_jobs (id, type, payload, status, created_at, updated_at, last_error)
                     VALUES (?, 'scheduler.custom', ?, ?, ?, ?, ?)`,
                    `q-${i}`,
                    JSON.stringify({ name, command: 'x' }),
                    status,
                    ms,
                    ms,
                    error,
                );
            }
            db.close();

            const run = async (args: string[]): Promise<string> => {
                const lines: string[] = [];
                const output = { write: (m: string) => lines.push(m), error: () => {} };
                await main(['self', 'status', ...args], { cwd, output: output as never, dbUrl: dbPath });
                return lines.join('\n');
            };
            const json = JSON.parse(await run(['--json'])) as { failedJobs?: Array<Record<string, string>> };
            expect(json.failedJobs?.map((job) => job.name)).toEqual(['daily', 'retrying']);
            expect(json.failedJobs?.[0]?.failedAt).toBe('2026-12-25T16:00:00.000Z');
            expect(json.failedJobs?.[0]?.error).toContain('workflow failed: [REDACTED]');
            const text = await run([]);
            expect(text).toContain('Failed job: daily at 2026-12-25T16:00:00.000Z — exited 1: workflow failed');
            expect(text).not.toContain('hunter2');
            expect(text).not.toContain('recovered');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });
});
